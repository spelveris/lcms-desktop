"""Plotting functions for LC-MS data visualization."""

import copy
import io
import os
import shutil
import subprocess
import tempfile
import textwrap
from typing import Optional
import xml.etree.ElementTree as ET
import numpy as np
import matplotlib.pyplot as plt
import matplotlib.figure
from matplotlib.backends.backend_agg import FigureCanvasAgg

# Set smaller default font sizes
plt.rcParams.update({
    # Prefer Arial so exported PDFs open in Affinity with matching text style.
    # If Arial is unavailable, fall back to common sans-serif fonts.
    'font.family': 'sans-serif',
    'font.sans-serif': ['Arial', 'Liberation Sans', 'DejaVu Sans'],
    'font.size': 8,
    'axes.titlesize': 9,
    'axes.labelsize': 8,
    'xtick.labelsize': 7,
    'ytick.labelsize': 7,
    'legend.fontsize': 7,
    'figure.titlesize': 10,
    # Embed TrueType fonts in PDF for better editability in vector editors.
    'pdf.fonttype': 42,
    'ps.fonttype': 42,
    # Keep SVG labels as text. Vector editors such as Affinity can misplace or
    # merge Matplotlib's reusable glyph paths when svg.fonttype is "path".
    'svg.fonttype': 'none',
})

import config
from data_reader import SampleData
from analysis import smooth_data, extract_eic
from chromatogram_export import time_change_sd_values


def _shift_sci_offset_left(ax: plt.Axes, x: float = -0.08) -> None:
    """Move scientific-notation offset text slightly left of the y-axis spine."""
    try:
        offset = ax.yaxis.get_offset_text()
        offset.set_x(x)
        offset.set_ha('left')
    except Exception:
        pass


def _apply_safe_scientific_y_format(ax: plt.Axes, scilimits: tuple[int, int] = (-2, 3)) -> None:
    """Apply scientific notation on the y-axis, falling back if mathtext parsing breaks."""
    try:
        ax.ticklabel_format(axis='y', style='scientific', scilimits=scilimits, useMathText=True)
        _shift_sci_offset_left(ax)
        canvas = getattr(getattr(ax, 'figure', None), 'canvas', None)
        if canvas is not None:
            try:
                canvas.draw()
            except Exception:
                ax.ticklabel_format(axis='y', style='scientific', scilimits=scilimits, useMathText=False)
                _shift_sci_offset_left(ax)
    except Exception:
        try:
            ax.ticklabel_format(axis='y', style='scientific', scilimits=scilimits, useMathText=False)
            _shift_sci_offset_left(ax)
        except Exception:
            pass


def _coerce_finite_float(value, default: float) -> float:
    """Return a finite float or a fallback default."""
    try:
        coerced = float(value)
    except (TypeError, ValueError):
        return float(default)
    if not np.isfinite(coerced):
        return float(default)
    return coerced


def _coerce_bool(value, default: bool) -> bool:
    if value is None:
        return default
    return bool(value)


def _component_mass_label(component: dict, fallback_digits=None) -> str:
    """Format only the display; never round a fitted or measured mass in data."""
    mass = float(component['mass'])
    digits = component.get('mass_display_decimals')
    if type(digits) is not int or not 0 <= digits <= 6:
        digits = 6 if component.get('isotope_aware') else (fallback_digits if fallback_digits is not None else 1 if mass >= 10000 else 2)
    return f'{mass:.{digits}f}'


def _normalize_deconvolution_export_results(deconv_results: list) -> list[dict]:
    """Keep only finite component values that Matplotlib can render safely."""
    normalized: list[dict] = []
    for item in deconv_results or []:
        if not isinstance(item, dict):
            continue
        mass = _coerce_finite_float(item.get('mass'), np.nan)
        intensity = _coerce_finite_float(item.get('intensity'), np.nan)
        if not np.isfinite(mass) or mass <= 0:
            continue
        if not np.isfinite(intensity) or intensity < 0:
            intensity = 0.0
        normalized.append({
            'mass': mass,
            'intensity': intensity,
            'mass_display_decimals': item.get('mass_display_decimals'),
            'isotope_aware': item.get('isotope_aware') is True,
        })
    normalized.sort(key=lambda item: item['intensity'], reverse=True)
    return normalized


def _sort_deconvolution_components_by_intensity(deconv_results: list) -> list[dict]:
    components: list[dict] = []
    for item in deconv_results or []:
        if isinstance(item, dict):
            components.append(item)
    components.sort(key=lambda item: _coerce_finite_float(item.get('intensity'), 0.0), reverse=True)
    return components


def _normalize_deconvolution_component(component: Optional[dict]) -> Optional[dict]:
    """Normalize one deconvolution component while preserving ion assignments."""
    if not isinstance(component, dict):
        return None

    mass = _coerce_finite_float(component.get('mass'), np.nan)
    intensity = _coerce_finite_float(component.get('intensity'), np.nan)
    if not np.isfinite(mass) or mass <= 0:
        return None
    if not np.isfinite(intensity) or intensity < 0:
        intensity = 0.0

    raw_mzs = component.get('ion_mzs') or []
    raw_intensities = component.get('ion_intensities') or []
    raw_charges = component.get('ion_charges') or []
    ion_count = min(len(raw_mzs), len(raw_intensities), len(raw_charges))

    ion_rows: list[tuple[float, float, int]] = []
    for idx in range(ion_count):
        mz_val = _coerce_finite_float(raw_mzs[idx], np.nan)
        intensity_val = _coerce_finite_float(raw_intensities[idx], np.nan)
        try:
            charge_val = int(round(float(raw_charges[idx])))
        except Exception:
            charge_val = 0
        if not np.isfinite(mz_val) or mz_val <= 0:
            continue
        if not np.isfinite(intensity_val) or intensity_val < 0:
            intensity_val = 0.0
        ion_rows.append((mz_val, intensity_val, charge_val))

    ion_rows.sort(key=lambda row: row[0])
    return {
        'mass': mass,
        'intensity': intensity,
        'ion_mzs': [row[0] for row in ion_rows],
        'ion_intensities': [row[1] for row in ion_rows],
        'ion_charges': [row[2] for row in ion_rows],
        'isotope_aware':component.get('isotope_aware') is True,
        'mass_display_decimals':component.get('mass_display_decimals'),
    }


def _normalize_spectrum_payload(spectrum: Optional[dict]) -> Optional[dict]:
    """Normalize a raw spectrum payload for export rendering."""
    if not isinstance(spectrum, dict):
        return None

    raw_mz = spectrum.get('mz') or []
    raw_intensity = spectrum.get('intensities') or []
    count = min(len(raw_mz), len(raw_intensity))
    if count <= 0:
        return None

    mz_vals = np.asarray(raw_mz[:count], dtype=float)
    intensity_vals = np.asarray(raw_intensity[:count], dtype=float)
    finite_mask = np.isfinite(mz_vals) & np.isfinite(intensity_vals)
    if not np.any(finite_mask):
        return None

    mz_vals = mz_vals[finite_mask]
    intensity_vals = intensity_vals[finite_mask]
    if mz_vals.size == 0:
        return None

    return {
        'mz': mz_vals,
        'intensities': np.clip(intensity_vals, a_min=0.0, a_max=None),
    }


def _get_deconvolution_panel_dimensions(base_fig_width: float = 8.0) -> tuple[float, float]:
    """Return the physical panel size used by the deconvolution mass export."""
    base_fig_width = max(1.0, _coerce_finite_float(base_fig_width, 8.0))
    base_fig_height = 5.5
    left, right = 0.125, 0.9
    bottom, top = 0.11, 0.88
    wspace = 0.3
    hspace = 0.45
    total_width_frac = right - left
    total_height_frac = top - bottom

    # GridSpec width/height allocation mirrors create_deconvolution_figure():
    panel_width_frac = total_width_frac / (2 + wspace)
    panel_height_frac = (2 * total_height_frac) / (1 + 2 + hspace)

    panel_width_in = base_fig_width * panel_width_frac
    panel_height_in = base_fig_height * panel_height_frac
    # Lock to the same hundredth-inch dimensions used by saved Matplotlib
    # figures so packaged and source exports keep identical plot-box sizes.
    return (
        float(np.floor(panel_width_in * 100.0) / 100.0),
        float(np.floor(panel_height_in * 100.0) / 100.0),
    )


def _apply_locked_deconvolution_export_layout(
    fig: matplotlib.figure.Figure, *, x_axis_width_multiplier: float = 1.0,
) -> None:
    """Lock the single-panel deconvolution export axes box to a stable size.

    The default ``tight_layout`` solver can subtly resize the plotting area based
    on sample-specific subtitles, labels, or annotations. For deconvolution mass
    exports we want the physical plot box to remain fixed between samples and
    between standard/dense variants so exported PDFs and images compare directly.
    """
    left, right = 0.25, 0.93
    extra = (right - left) * (x_axis_width_multiplier - 1)
    canvas_multiplier = 1 + extra
    if extra:
        fig.set_figwidth(fig.get_figwidth() * canvas_multiplier)
    fig.subplots_adjust(left=left / canvas_multiplier, right=(right + extra) / canvas_multiplier,
                        bottom=0.18, top=0.83)


def _apply_side_by_side_deconvolution_export_layout(fig: matplotlib.figure.Figure) -> None:
    """Lock side-by-side panels to the same plot-box size as standard export."""
    fig.subplots_adjust(
        left=0.1316,
        right=0.934,
        bottom=0.18,
        top=0.83,
        wspace=0.36,
    )


def _get_time_change_axis_box_inches(plot_area_width_in: float, panel_height_in: float) -> tuple[float, float, float, float]:
    """Return the fixed Time Change axes box in physical inches."""
    return (
        plot_area_width_in * 0.25,
        panel_height_in * 0.18,
        plot_area_width_in * 0.68,
        panel_height_in * 0.65,
    )


def _apply_time_change_export_layout(
    fig: matplotlib.figure.Figure,
    plot_area_width_in: float,
    panel_height_in: float,
) -> None:
    """Keep Time Change plot-box dimensions stable while the canvas grows."""
    if not fig.axes:
        return
    fig_width_in, fig_height_in = fig.get_size_inches()
    left_in, bottom_in, width_in, height_in = _get_time_change_axis_box_inches(
        plot_area_width_in,
        panel_height_in,
    )
    fig.axes[0].set_position([
        left_in / fig_width_in,
        bottom_in / fig_height_in,
        width_in / fig_width_in,
        height_in / fig_height_in,
    ])


def _get_time_change_legend_columns(trace_count: int, max_rows: int = 5) -> int:
    """Use more legend columns as the Time Change export gains traces."""
    if trace_count <= 0:
        return 1
    max_rows = max(1, int(max_rows))
    return max(1, int(np.ceil(trace_count / float(max_rows))))


def _get_time_change_legend_max_rows(axis_height_in: float, font_size_pt: float) -> int:
    """Estimate how many legend rows can fit beside the Time Change plot box."""
    font_height_in = max(1.0, font_size_pt) / 72.0
    row_height_in = font_height_in * 1.45
    if axis_height_in <= 0 or row_height_in <= 0:
        return 5
    return max(1, int(np.floor(axis_height_in / row_height_in)))


def _estimate_time_change_legend_width_in(labels: list[str], columns: int, font_size_pt: float) -> float:
    """Estimate legend width so the initial canvas usually contains it."""
    if not labels:
        return 0.0
    max_label_chars = max(len(str(label)) for label in labels)
    char_width_in = (font_size_pt / 72.0) * 0.55
    text_width_in = max_label_chars * char_width_in
    column_width_in = 0.38 + text_width_in
    return (columns * column_width_in) + (max(0, columns - 1) * 0.22) + 0.10


def _fit_time_change_legend_in_canvas(
    fig: matplotlib.figure.Figure,
    legend,
    plot_area_width_in: float,
    panel_height_in: float,
    right_margin_in: float = 0.12,
) -> None:
    """Expand only the canvas width if the outside legend would be clipped."""
    if legend is None:
        return
    for _ in range(3):
        fig.canvas.draw()
        renderer = fig.canvas.get_renderer()
        legend_bbox = legend.get_window_extent(renderer=renderer).transformed(
            fig.dpi_scale_trans.inverted()
        )
        fig_width_in, fig_height_in = fig.get_size_inches()
        required_width_in = float(legend_bbox.x1) + right_margin_in
        if required_width_in <= fig_width_in + 1e-3:
            break
        fig.set_size_inches(required_width_in, fig_height_in, forward=True)
        _apply_time_change_export_layout(fig, plot_area_width_in, panel_height_in)


def _get_time_change_visible_endpoint(line, y_limits: tuple[float, float]) -> Optional[tuple[float, float]]:
    """Find the final visible point, including a crossing of a manual Y limit."""
    x_values, y_values = line.get_data()
    bottom, top = y_limits
    if bottom <= y_values[-1] <= top:
        return float(x_values[-1]), float(y_values[-1])
    for index in range(len(y_values) - 2, -1, -1):
        y_start, y_end = float(y_values[index]), float(y_values[index + 1])
        delta = y_end - y_start
        if delta == 0:
            continue
        entry, exit = sorted(((bottom - y_start) / delta, (top - y_start) / delta))
        visible_start, visible_end = max(0.0, entry), min(1.0, exit)
        if visible_start <= visible_end:
            x_start, x_end = float(x_values[index]), float(x_values[index + 1])
            return x_start + visible_end * (x_end - x_start), y_start + visible_end * delta
    return None


def _space_time_change_trace_ends(
    fig: matplotlib.figure.Figure,
    trace_lines: dict[int, object],
    labels: list,
    y_offset_step: float,
    offset_guide_line,
    expand_y_lower: bool,
    expand_y_upper: bool,
) -> None:
    """Translate named runs vertically while retaining their original shapes."""
    if len(labels) < 2:
        return
    ax = fig.axes[0]
    fig.canvas.draw()
    renderer = fig.canvas.get_renderer()
    points_per_pixel = 72.0 / fig.dpi
    axis_height = ax.bbox.height * points_per_pixel
    label_height = max(label.get_window_extent(renderer).height for label in labels) * points_per_pixel
    lower, upper = ax.get_ylim()
    original_span = upper - lower
    native_pitch = abs(y_offset_step) / original_span * axis_height
    label_padding = label_height / 2.0 + 1.0
    # Fixed axes, fonts and manual bounds take priority for unusually dense sets.
    # Such sets retain equal rows even when a full text-height gap cannot fit.
    pitch = min(max(native_pitch, label_height + 3.0),
                max(0.0, axis_height - 2.0 * label_padding) / (len(labels) - 1))
    row_fraction = np.arange(len(labels)) * pitch / axis_height
    if y_offset_step < 0:
        row_fraction = -row_fraction
    indices = [int(label.get_gid().rsplit('-', 1)[-1]) for label in labels]
    lines = [trace_lines[index] for index in indices]
    original_y = [np.asarray(line.get_ydata(), dtype=float) for line in lines]
    tails = np.array([values[-1] for values in original_y])
    # The shaded uncertainty is part of a run's shape and must fit alongside
    # its mean when the automatic names layout expands the Y span.
    widths = [getattr(line, '_time_change_sd', 0.0) for line in lines]
    profile_lower = np.array([np.min(values - sd) - tail
                              for values, sd, tail in zip(original_y, widths, tails)])
    profile_upper = np.array([np.max(values + sd) - tail
                              for values, sd, tail in zip(original_y, widths, tails)])
    padding_fraction = label_padding / axis_height

    if expand_y_lower or expand_y_upper:
        # With a fixed physical row pitch, data offsets grow with the Y span.
        # Solve the required span directly rather than repeatedly autoscaling.
        lower_constant = np.concatenate((profile_lower, np.zeros(len(labels))))
        upper_constant = np.concatenate((profile_upper, np.zeros(len(labels))))
        lower_fraction = np.concatenate((row_fraction, row_fraction - padding_fraction))
        upper_fraction = np.concatenate((row_fraction, row_fraction + padding_fraction))
        denominator = 1.0 - upper_fraction[:, None] + lower_fraction[None, :]
        numerator = upper_constant[:, None] - lower_constant[None, :]
        feasible = denominator > 1e-12
        required_span = max(original_span, float(np.max(numerator[feasible] / denominator[feasible])))
        if required_span > original_span * (1.0 + 1e-9):
            required_span *= 1.02
            if expand_y_upper:
                upper = lower + required_span
            else:
                lower = upper - required_span
            ax.set_ylim(lower, upper)

    span = upper - lower
    row_offsets = row_fraction * span
    padding = padding_fraction * span
    tail_lower = float(np.max(lower + padding - row_offsets))
    tail_upper = float(np.min(upper - padding - row_offsets))
    shape_lower = max(tail_lower, float(np.max(lower - profile_lower - row_offsets)))
    shape_upper = min(tail_upper, float(np.min(upper - profile_upper - row_offsets)))
    # Prefer an anchor that keeps every peak visible. If manual bounds prevent
    # that, keep the chosen bounds and all tail/name centres inside the axes.
    anchor_lower, anchor_upper = ((shape_lower, shape_upper) if shape_lower <= shape_upper
                                  else (tail_lower, tail_upper))
    anchor = float(np.clip(np.median(tails - row_offsets), anchor_lower, anchor_upper))
    shifts = {}
    for row, (index, line, label, values) in enumerate(zip(indices, lines, labels, original_y)):
        shift = anchor + row_offsets[row] - tails[row]
        line.set_ydata(values + shift)
        band = getattr(line, '_time_change_sd_band', None)
        if band is not None:
            for path in band.get_paths():
                path.vertices[:, 1] += shift
        label.xy = (float(line.get_xdata()[-1]), float(line.get_ydata()[-1]))
        shifts[index] = shift
    if offset_guide_line is not None:
        guide_y = np.asarray(offset_guide_line.get_ydata(), dtype=float).copy()
        for index, shift in shifts.items():
            guide_y[index] += shift
        offset_guide_line.set_ydata(guide_y)


def _add_time_change_trace_labels(
    fig: matplotlib.figure.Figure,
    trace_lines: dict[int, object],
    plot_area_width_in: float,
    panel_height_in: float,
    font_size_pt: float,
    y_offset_step: float,
    offset_guide_line=None,
    expand_y_lower: bool = False,
    expand_y_upper: bool = False,
) -> None:
    """Center each name on its own line end with a three-point horizontal gap."""
    ax = fig.axes[0]
    labels = []
    for index, line in sorted(trace_lines.items()):
        endpoint = _get_time_change_visible_endpoint(line, ax.get_ylim())
        if endpoint is None:
            continue
        annotation = ax.annotate(
            line.get_label(), xy=endpoint, xytext=(3, 0), textcoords='offset points',
            ha='left', va='center', fontsize=font_size_pt, color='black',
            parse_math=False, annotation_clip=False, clip_on=False,
        )
        annotation.set_gid(f'timechange-trace-label-{index}')
        labels.append(annotation)
    if not labels:
        return

    _space_time_change_trace_ends(
        fig, trace_lines, labels, y_offset_step, offset_guide_line,
        expand_y_lower, expand_y_upper,
    )

    # Extra right margin accommodates the full names at the original plot size.
    for _ in range(3):
        fig.canvas.draw()
        renderer = fig.canvas.get_renderer()
        boxes = [label.get_window_extent(renderer=renderer) for label in labels]
        width, height = fig.get_size_inches()
        required_width = max(box.x1 for box in boxes) / fig.dpi + 0.12
        if required_width <= width:
            break
        fig.set_size_inches(required_width, height, forward=True)
        _apply_time_change_export_layout(fig, plot_area_width_in, panel_height_in)


def create_single_panel(
    ax: plt.Axes,
    times: np.ndarray,
    data: np.ndarray,
    label: str = "",
    color: str = "#1f77b4",
    xlabel: str = "Time (min)",
    ylabel: str = "Intensity",
    smoothing: int = 0,
    line_width: float = 0.8,
    show_grid: bool = False,
    y_scale: str = "linear"
) -> None:
    """
    Create a single chromatogram panel.

    Args:
        ax: Matplotlib axes to plot on
        times: Time array
        data: Intensity array
        label: Legend label
        color: Line color
        xlabel: X-axis label
        ylabel: Y-axis label
        smoothing: Smoothing window size (0 = no smoothing)
        line_width: Width of the plot line
        show_grid: Whether to show grid
        y_scale: Y-axis scale ('linear' or 'log')
    """
    if times is None or data is None:
        ax.text(0.5, 0.5, "No data available", ha='center', va='center', transform=ax.transAxes)
        return

    plot_data = smooth_data(data, smoothing) if smoothing > 0 else data

    ax.plot(times, plot_data, color=color, label=label, linewidth=line_width)
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)

    if label:
        ax.legend(loc='upper right')

    if show_grid:
        ax.grid(True, alpha=0.3)

    if y_scale == 'log':
        ax.set_yscale('log')
    else:
        _apply_safe_scientific_y_format(ax, scilimits=(-2, 3))

    ax.set_xlim(times[0], times[-1])


def create_overlay_panel(
    ax: plt.Axes,
    samples: list[tuple[str, np.ndarray, np.ndarray]],
    colors: Optional[list[str]] = None,
    xlabel: str = "Time (min)",
    ylabel: str = "Intensity",
    smoothing: int = 0,
    normalize: bool = False,
    line_width: float = 0.8,
    show_grid: bool = False,
    y_scale: str = "linear"
) -> None:
    """
    Create an overlay plot with multiple traces.

    Args:
        ax: Matplotlib axes to plot on
        samples: List of (label, times, data) tuples
        colors: Optional list of colors for each trace
        xlabel: X-axis label
        ylabel: Y-axis label
        smoothing: Smoothing window size
        normalize: Whether to normalize each trace
        line_width: Width of plot lines
        show_grid: Whether to show grid
        y_scale: Y-axis scale ('linear' or 'log')
    """
    if not samples:
        ax.text(0.5, 0.5, "No data available", ha='center', va='center', transform=ax.transAxes)
        return

    if colors is None:
        colors = config.EIC_COLORS

    x_min, x_max = float('inf'), float('-inf')

    for i, (label, times, data) in enumerate(samples):
        if times is None or data is None:
            continue

        color = colors[i % len(colors)]
        plot_data = smooth_data(data, smoothing) if smoothing > 0 else data

        if normalize and np.max(plot_data) > 0:
            plot_data = plot_data / np.max(plot_data)

        ax.plot(times, plot_data, color=color, label=label, linewidth=line_width)

        x_min = min(x_min, times[0])
        x_max = max(x_max, times[-1])

    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    ax.legend(loc='upper right', fontsize='small')

    if x_min < x_max:
        ax.set_xlim(x_min, x_max)

    if show_grid:
        ax.grid(True, alpha=0.3)

    if y_scale == 'log':
        ax.set_yscale('log')
    else:
        _apply_safe_scientific_y_format(ax, scilimits=(-2, 3))


def create_time_progression_figure(
    samples: list[SampleData],
    labels: list[str],
    uv_wavelength: float = config.UV_WAVELENGTH,
    eic_targets: Optional[list[float]] = None,
    style: Optional[dict] = None,
    mz_window: float = config.DEFAULT_MZ_WINDOW,
    uv_smoothing: int = config.UV_SMOOTHING_WINDOW,
    eic_smoothing: int = config.EIC_SMOOTHING_WINDOW,
    metadata_method: Optional[str] = None,
    metadata_files: Optional[str] = None,
) -> matplotlib.figure.Figure:
    """
    Create a multi-panel figure comparing samples across timepoints.

    Args:
        samples: List of SampleData objects (should be 2-3)
        labels: Labels for each sample (e.g., ["Initial", "Mid", "Overnight"])
        uv_wavelength: UV wavelength to extract
        eic_targets: List of m/z values for EIC extraction
        style: Dictionary with style settings (colors, line_width, show_grid, etc.)
        mz_window: m/z window for EIC extraction
        uv_smoothing: Smoothing window for UV
        eic_smoothing: Smoothing window for EIC

    Returns:
        Matplotlib Figure object
    """
    # Default style settings
    if style is None:
        style = {}
    fig_width = style.get('fig_width', 10)
    fig_height_per_panel = style.get('fig_height_per_panel', 3)
    line_width = style.get('line_width', 0.8)
    show_grid = style.get('show_grid', False)
    y_scale = style.get('y_scale', 'linear')
    custom_colors = style.get('colors', {})
    labels_config = style.get('labels', {})

    # Get label templates
    title = labels_config.get('title_progression', 'Time Progression Analysis')
    x_label = labels_config.get('x_label', 'Time (min)')
    y_label_uv_template = labels_config.get('y_label_uv', 'UV {wavelength}nm (mAU)')
    y_label_tic = labels_config.get('y_label_tic', 'TIC Intensity')
    y_label_eic = labels_config.get('y_label_eic', 'EIC Intensity')
    panel_title_uv_template = labels_config.get('panel_title_uv', 'UV Chromatogram ({wavelength} nm)')
    panel_title_tic = labels_config.get('panel_title_tic', 'Total Ion Chromatogram (TIC)')
    panel_title_eic_template = labels_config.get('panel_title_eic', 'EIC m/z {mz} (±{window})')

    if eic_targets is None:
        eic_targets = config.DEFAULT_MZ_VALUES

    n_eics = len(eic_targets)
    n_rows = 2 + n_eics  # UV + TIC + EICs

    fig, axes = plt.subplots(n_rows, 1, figsize=(fig_width, fig_height_per_panel * n_rows))
    if n_rows == 1:
        axes = [axes]

    # Keep title close to the first panel.
    fig.suptitle(title, fontsize=10, fontweight='bold', y=0.978)

    # Render optional metadata inside the figure so exports include it.
    # Wrap long file lists and place metadata at bottom-left.
    meta_lines: list[str] = []
    metadata_font_size = 7
    left_x = 0.005
    if metadata_method:
        meta_lines.append(f"Method: {metadata_method}")
    if metadata_files:
        # Use nearly full figure width before wrapping.
        usable_width_frac = 0.995 - left_x
        usable_points = fig_width * 72.0 * usable_width_frac
        avg_char_points = metadata_font_size * 0.56
        wrap_width = max(140, int(usable_points / max(1.0, avg_char_points)))
        wrapped = textwrap.wrap(f"Files: {metadata_files}", width=wrap_width)
        if wrapped:
            meta_lines.extend(wrapped)
    metadata_line_step = 0.024
    if meta_lines:
        y = 0.008
        for line in reversed(meta_lines):
            fig.text(left_x, y, line, ha='left', va='bottom', fontsize=metadata_font_size)
            y += metadata_line_step

    # Define colors based on number of samples
    color_initial = custom_colors.get('initial', config.TIME_COLORS["initial"])
    color_mid = custom_colors.get('mid', config.TIME_COLORS["mid"])
    color_final = custom_colors.get('final', config.TIME_COLORS["final"])

    if len(samples) == 2:
        colors = [color_initial, color_final]
    elif len(samples) >= 3:
        colors = [color_initial, color_mid, color_final]
        # Extend color list for 4+ samples while preserving the first three
        # semantic colors (initial/mid/final).
        for c in config.EIC_COLORS:
            if len(colors) >= len(samples):
                break
            if c not in colors:
                colors.append(c)
        while len(colors) < len(samples):
            colors.append(config.EIC_COLORS[len(colors) % len(config.EIC_COLORS)])
    else:
        colors = [color_initial]

    # Format label templates
    y_label_uv = y_label_uv_template.format(wavelength=uv_wavelength)
    panel_title_uv = panel_title_uv_template.format(wavelength=uv_wavelength)

    # Panel 1: UV overlay
    uv_traces = []
    for i, sample in enumerate(samples):
        trace = sample.get_uv_trace(uv_wavelength)
        if trace is not None:
            uv_times, uv_data, _ = trace
            uv_traces.append((labels[i], uv_times, uv_data))

    create_overlay_panel(
        axes[0], uv_traces, colors=colors,
        xlabel=x_label if 0 == (n_rows - 1) else "",
        ylabel=y_label_uv,
        smoothing=uv_smoothing,
        line_width=line_width,
        show_grid=show_grid,
        y_scale=y_scale
    )
    axes[0].set_title(panel_title_uv)

    # Panel 2: TIC overlay
    tic_traces = []
    for i, sample in enumerate(samples):
        if sample.tic is not None and sample.ms_times is not None:
            tic_traces.append((labels[i], sample.ms_times, sample.tic))

    create_overlay_panel(
        axes[1], tic_traces, colors=colors,
        xlabel=x_label if 1 == (n_rows - 1) else "",
        ylabel=y_label_tic,
        smoothing=eic_smoothing,
        line_width=line_width,
        show_grid=show_grid,
        y_scale=y_scale
    )
    axes[1].set_title(panel_title_tic)

    # Panels 3+: EIC for each target m/z
    for j, target_mz in enumerate(eic_targets):
        eic_traces = []
        for i, sample in enumerate(samples):
            eic = extract_eic(sample, target_mz, mz_window)
            if eic is not None and sample.ms_times is not None:
                eic_traces.append((labels[i], sample.ms_times, eic))

        panel_title_eic = panel_title_eic_template.format(mz=f"{target_mz:.2f}", window=mz_window)

        create_overlay_panel(
            axes[2 + j], eic_traces, colors=colors,
            xlabel=x_label if (2 + j) == (n_rows - 1) else "",
            ylabel=y_label_eic,
            smoothing=eic_smoothing,
            line_width=line_width,
            show_grid=show_grid,
            y_scale=y_scale
        )
        axes[2 + j].set_title(panel_title_eic)

    # Show x tick labels only on the bottom panel to avoid inter-panel overlap.
    for idx, ax in enumerate(axes):
        if idx < (n_rows - 1):
            ax.tick_params(axis='x', labelbottom=False)

    # Keep title-to-graph spacing tight while avoiding overlap.
    top_margin = 0.972
    bottom_margin = 0.025 + (metadata_line_step * len(meta_lines))
    bottom_margin = min(0.26, max(0.045, bottom_margin))

    try:
        plt.tight_layout(rect=(0.0, bottom_margin, 1.0, top_margin))
        # Keep panel-to-panel spacing stable across reruns to avoid occasional
        # title/x-label overlap on first render.
        fig.subplots_adjust(hspace=0.28)
    except Exception:
        # Avoid hard-failing on occasional text-layout parser errors on some
        # desktop environments; keep rendering with explicit spacing.
        fig.subplots_adjust(top=top_margin, bottom=bottom_margin, hspace=0.28)
    return fig


def create_single_sample_figure(
    sample: SampleData,
    uv_wavelength: float = config.UV_WAVELENGTH,
    uv_wavelengths: Optional[list[float]] = None,
    eic_targets: Optional[list[float]] = None,
    style: Optional[dict] = None,
    mz_window: float = config.DEFAULT_MZ_WINDOW,
    uv_smoothing: int = config.UV_SMOOTHING_WINDOW,
    eic_smoothing: int = config.EIC_SMOOTHING_WINDOW
) -> matplotlib.figure.Figure:
    """
    Create a multi-panel figure for a single sample.

    Args:
        sample: SampleData object
        uv_wavelength: UV wavelength to extract (deprecated, use uv_wavelengths)
        uv_wavelengths: List of UV wavelengths to extract
        eic_targets: List of m/z values for EIC extraction
        style: Dictionary with style settings
        mz_window: m/z window for EIC extraction
        uv_smoothing: Smoothing window for UV
        eic_smoothing: Smoothing window for EIC

    Returns:
        Matplotlib Figure object
    """
    # Default style settings
    if style is None:
        style = {}
    fig_width = style.get('fig_width', 10)
    fig_height_per_panel = style.get('fig_height_per_panel', 3)
    line_width = style.get('line_width', 0.8)
    show_grid = style.get('show_grid', False)
    y_scale = style.get('y_scale', 'linear')
    labels_config = style.get('labels', {})

    # Get label templates
    title_template = labels_config.get('title_single', 'Sample: {name}')
    x_label = labels_config.get('x_label', 'Time (min)')
    y_label_uv_template = labels_config.get('y_label_uv', 'UV {wavelength}nm (mAU)')
    y_label_tic = labels_config.get('y_label_tic', 'TIC Intensity')
    y_label_eic = labels_config.get('y_label_eic', 'EIC Intensity')
    panel_title_uv_template = labels_config.get('panel_title_uv', 'UV Chromatogram ({wavelength} nm)')
    panel_title_tic = labels_config.get('panel_title_tic', 'Total Ion Chromatogram (TIC)')
    panel_title_eic_template = labels_config.get('panel_title_eic', 'EIC m/z {mz} (±{window})')

    # Format label templates
    title = title_template.format(name=sample.name)

    # Support both single wavelength (legacy) and multiple wavelengths.
    # Explicit empty list means "do not include UV panels".
    if uv_wavelengths is None:
        uv_wavelengths = [uv_wavelength]

    if eic_targets is None:
        eic_targets = []

    n_uvs = len(uv_wavelengths)
    n_eics = len(eic_targets)
    n_rows = n_uvs + 1 + n_eics  # UV panels + TIC + EICs

    fig, axes = plt.subplots(n_rows, 1, figsize=(fig_width, fig_height_per_panel * n_rows))
    if n_rows == 1:
        axes = [axes]

    fig.suptitle(title, fontsize=10, fontweight='bold', y=1.005)

    # UV panels - one for each wavelength
    for i, wl in enumerate(uv_wavelengths):
        trace = sample.get_uv_trace(wl)
        uv_times, uv_data, actual_wavelength = trace if trace is not None else (None, None, wl)
        y_label_uv = y_label_uv_template.format(wavelength=actual_wavelength)
        panel_title_uv = panel_title_uv_template.format(wavelength=actual_wavelength)
        create_single_panel(
            axes[i],
            uv_times, uv_data,
            xlabel=x_label,
            ylabel=y_label_uv,
            color="#1f77b4",
            smoothing=uv_smoothing,
            line_width=line_width,
            show_grid=show_grid,
            y_scale=y_scale
        )
        axes[i].set_title(panel_title_uv)

    # TIC panel (after all UV panels)
    tic_idx = n_uvs
    create_single_panel(
        axes[tic_idx],
        sample.ms_times, sample.tic,
        xlabel=x_label,
        ylabel=y_label_tic,
        color="#ff7f0e",
        smoothing=eic_smoothing,
        line_width=line_width,
        show_grid=show_grid,
        y_scale=y_scale
    )
    axes[tic_idx].set_title(panel_title_tic)

    # EIC panels
    for j, target_mz in enumerate(eic_targets):
        eic = extract_eic(sample, target_mz, mz_window)
        panel_title_eic = panel_title_eic_template.format(mz=f"{target_mz:.2f}", window=mz_window)
        create_single_panel(
            axes[tic_idx + 1 + j],
            sample.ms_times, eic,
            xlabel=x_label,
            ylabel=y_label_eic,
            color=config.EIC_COLORS[j % len(config.EIC_COLORS)],
            smoothing=eic_smoothing,
            line_width=line_width,
            show_grid=show_grid,
            y_scale=y_scale
        )
        axes[tic_idx + 1 + j].set_title(panel_title_eic)

    try:
        plt.tight_layout()
    except Exception:
        fig.subplots_adjust(top=0.95, bottom=0.08, hspace=0.34)
    return fig


def _normalize_eic_targets(eic_targets) -> list[dict]:
    """Normalize EIC targets to {mz, polarity} objects."""
    normalized = []
    if not eic_targets:
        return normalized

    for raw in eic_targets:
        polarity = 'positive'
        mz_value = raw
        if isinstance(raw, dict):
            mz_value = raw.get('mz', raw.get('target_mz'))
            polarity = str(raw.get('polarity', 'positive')).strip().lower()
        try:
            mz = float(mz_value)
        except Exception:
            continue
        if not np.isfinite(mz):
            continue
        normalized.append({
            'mz': mz,
            'polarity': 'negative' if polarity == 'negative' else 'positive',
        })
    return normalized


def _get_ms_trace_for_polarity(
    sample: SampleData,
    polarity: str = 'positive',
) -> tuple[Optional[np.ndarray], Optional[np.ndarray]]:
    """Select the polarity-specific time axis and TIC, with safe fallback."""
    pol = 'negative' if str(polarity).strip().lower() == 'negative' else 'positive'
    if pol == 'negative' and sample.ms_times_neg is not None and sample.tic_neg is not None:
        return sample.ms_times_neg, sample.tic_neg
    if pol == 'positive' and sample.ms_times_pos is not None and sample.tic_pos is not None:
        return sample.ms_times_pos, sample.tic_pos
    return sample.ms_times, sample.tic


def _set_chrom_xlim(ax: plt.Axes, times: Optional[np.ndarray], start_at_zero: bool = True) -> None:
    """Keep exported chromatograms aligned with the frontend time-axis behavior."""
    if times is None or len(times) == 0:
        return
    start = 0.0 if start_at_zero else float(times[0])
    end = float(times[-1])
    if end > start:
        ax.set_xlim(start, end)


def create_single_sample_export_figure(
    sample: SampleData,
    uv_wavelengths: Optional[list[float]] = None,
    eic_targets: Optional[list[dict]] = None,
    style: Optional[dict] = None,
    mz_window: float = config.DEFAULT_MZ_WINDOW,
    uv_smoothing: int = config.UV_SMOOTHING_WINDOW,
    eic_smoothing: int = config.EIC_SMOOTHING_WINDOW
) -> matplotlib.figure.Figure:
    """
    Create a vector-export figure that matches the Simple Sample tab more closely.

    Supports multiple UV traces, dual-polarity TIC panels, and polarity-aware EICs.
    """
    if style is None:
        style = {}
    fig_width = style.get('fig_width', 10)
    fig_height_per_panel = style.get('fig_height_per_panel', 2.9)
    line_width = style.get('line_width', 0.8)
    show_grid = style.get('show_grid', False)
    y_scale = style.get('y_scale', 'linear')
    labels_config = style.get('labels', {})

    title_template = labels_config.get('title_single', 'Sample: {name}')
    x_label = labels_config.get('x_label', 'Time (min)')
    y_label_uv_template = labels_config.get('y_label_uv', 'UV {wavelength}nm (mAU)')
    y_label_tic = labels_config.get('y_label_tic', 'TIC Intensity')
    y_label_eic = labels_config.get('y_label_eic', 'EIC Intensity')
    panel_title_uv_template = labels_config.get('panel_title_uv', 'UV Chromatogram ({wavelength} nm)')
    panel_title_tic = labels_config.get('panel_title_tic', 'Total Ion Chromatogram (TIC)')
    panel_title_eic_template = labels_config.get('panel_title_eic', 'EIC m/z {mz} (±{window})')

    title = title_template.format(name=sample.name)
    if uv_wavelengths is None:
        uv_wavelengths = []
    targets = _normalize_eic_targets(eic_targets)

    tic_panels: list[dict] = []
    if sample.ms_times_pos is not None and sample.tic_pos is not None and sample.ms_times_neg is not None and sample.tic_neg is not None:
        tic_panels.append({
            'title': f"{panel_title_tic} (+)",
            'times': sample.ms_times_pos,
            'data': sample.tic_pos,
            'color': '#1f77b4',
        })
        tic_panels.append({
            'title': f"{panel_title_tic} (-)",
            'times': sample.ms_times_neg,
            'data': sample.tic_neg,
            'color': '#d62728',
        })
    else:
        tic_panels.append({
            'title': panel_title_tic,
            'times': sample.ms_times,
            'data': sample.tic,
            'color': '#ff7f0e',
        })

    n_rows = max(1, len(uv_wavelengths) + len(tic_panels) + len(targets))
    fig, axes = plt.subplots(n_rows, 1, figsize=(fig_width, fig_height_per_panel * n_rows))
    if n_rows == 1:
        axes = [axes]

    fig.suptitle(title, fontsize=10, fontweight='bold', y=0.992)

    row_idx = 0
    for wl in uv_wavelengths:
        trace = sample.get_uv_trace(wl)
        uv_times, uv_data, actual_wavelength = trace if trace is not None else (None, None, wl)
        y_label_uv = y_label_uv_template.format(wavelength=actual_wavelength)
        panel_title_uv = panel_title_uv_template.format(wavelength=actual_wavelength)
        create_single_panel(
            axes[row_idx],
            uv_times, uv_data,
            xlabel=x_label,
            ylabel=y_label_uv,
            color="#1f77b4",
            smoothing=uv_smoothing,
            line_width=line_width,
            show_grid=show_grid,
            y_scale=y_scale
        )
        axes[row_idx].set_title(panel_title_uv)
        _set_chrom_xlim(axes[row_idx], uv_times)
        row_idx += 1

    for tic_panel in tic_panels:
        create_single_panel(
            axes[row_idx],
            tic_panel['times'], tic_panel['data'],
            xlabel=x_label,
            ylabel=y_label_tic,
            color=tic_panel['color'],
            smoothing=eic_smoothing,
            line_width=line_width,
            show_grid=show_grid,
            y_scale=y_scale
        )
        axes[row_idx].set_title(tic_panel['title'])
        _set_chrom_xlim(axes[row_idx], tic_panel['times'])
        row_idx += 1

    for i, target in enumerate(targets):
        polarity = target['polarity']
        polarity_suffix = ' (-)' if polarity == 'negative' else ' (+)'
        mz = target['mz']
        times, _ = _get_ms_trace_for_polarity(sample, polarity)
        eic = extract_eic(sample, mz, mz_window, ion_mode=polarity)
        panel_title_eic = panel_title_eic_template.format(mz=f"{mz:.2f}", window=mz_window)
        create_single_panel(
            axes[row_idx],
            times, eic,
            xlabel=x_label,
            ylabel=y_label_eic,
            color=config.EIC_COLORS[i % len(config.EIC_COLORS)],
            smoothing=eic_smoothing,
            line_width=line_width,
            show_grid=show_grid,
            y_scale=y_scale
        )
        axes[row_idx].set_title(f"{panel_title_eic}{polarity_suffix}")
        _set_chrom_xlim(axes[row_idx], times)
        row_idx += 1

    for idx, ax in enumerate(axes):
        if idx < (len(axes) - 1):
            ax.tick_params(axis='x', labelbottom=False)
            ax.set_xlabel("")

    try:
        plt.tight_layout(rect=(0.0, 0.0, 1.0, 0.982))
    except Exception:
        fig.subplots_adjust(top=0.95, bottom=0.06, hspace=0.34)
    return fig


def create_eic_comparison_figure(
    sample: SampleData,
    mz_values: list,
    mz_window: float = config.DEFAULT_MZ_WINDOW,
    smoothing: int = config.EIC_SMOOTHING_WINDOW,
    overlay: bool = True,
    normalize: bool = True,
    selected_peaks_by_mz: Optional[dict[str, list[dict]]] = None,
    style: Optional[dict] = None,
) -> matplotlib.figure.Figure:
    """
    Create a figure comparing multiple EICs from a single sample.

    Args:
        sample: SampleData object
        mz_values: List of m/z values to extract
        mz_window: m/z window for extraction
        smoothing: Smoothing window size
        overlay: If True, overlay all EICs; if False, separate panels

    Returns:
        Matplotlib Figure object
    """
    style = style or {}
    labels_config = style.get('labels', {})
    fig_width = style.get('fig_width', 10.5)
    fig_height = style.get('fig_height', 3.8 if overlay else max(3.0, 2.6 * max(1, len(mz_values or []))))
    line_width = style.get('line_width', 0.9)
    show_grid = style.get('show_grid', False)
    title_fs = style.get('title_font_size', 10)
    panel_title_fs = style.get('panel_title_font_size', 9)
    axis_label_fs = style.get('axis_label_font_size', 8)
    tick_fs = style.get('tick_font_size', 7)
    legend_fs = style.get('legend_font_size', 7)
    peak_label_fs = style.get('peak_label_font_size', 7)
    overlay_title = labels_config.get('title_eic_overlay', 'Extracted Ion Chromatograms')
    x_label = labels_config.get('x_label', 'Time (min)')
    y_label = labels_config.get('y_label_eic', 'EIC Intensity')

    if selected_peaks_by_mz is None:
        selected_peaks_by_mz = {}
    targets = _normalize_eic_targets(mz_values)

    if overlay:
        fig, ax = plt.subplots(figsize=(fig_width, fig_height))
        global_y_max = 0.0

        for i, target in enumerate(targets):
            mz = target['mz']
            polarity = target['polarity']
            eic = extract_eic(sample, mz, mz_window, ion_mode=polarity)
            times, _ = _get_ms_trace_for_polarity(sample, polarity)
            if eic is None or times is None:
                continue

            plot_data = smooth_data(eic, smoothing) if smoothing > 0 else eic
            if normalize and np.max(plot_data) > 0:
                plot_data = plot_data / np.max(plot_data)

            color = config.EIC_COLORS[i % len(config.EIC_COLORS)]
            polarity_suffix = ' (-)' if polarity == 'negative' else ' (+)'
            ax.plot(times, plot_data, color=color, linewidth=line_width, label=f"m/z {mz:.2f}{polarity_suffix}")
            global_y_max = max(global_y_max, float(np.max(plot_data)) if len(plot_data) > 0 else 0.0)

            regions = selected_peaks_by_mz.get(f"{mz:.4f}", [])
            for region in regions:
                start = float(region.get("start", times[0]))
                end = float(region.get("end", times[-1]))
                number = region.get("number")
                apex_time = float(region.get("apex_time", (start + end) / 2.0))
                if end <= start:
                    continue
                mask = (times >= start) & (times <= end)
                if not np.any(mask):
                    continue
                ax.fill_between(times[mask], 0, plot_data[mask], color="gray", alpha=0.18, linewidth=0, zorder=0)
                if number is not None:
                    local_times = times[mask]
                    local_data = plot_data[mask]
                    if len(local_data) > 0:
                        peak_idx = int(np.argmax(local_data))
                        label_x = float(local_times[peak_idx])
                        label_y = float(local_data[peak_idx])
                    else:
                        label_x = apex_time
                        label_y = float(np.interp(apex_time, times, plot_data))
                    y_offset = 0.03 * max(1.0, global_y_max)
                    ax.text(label_x, label_y + y_offset, f"P{number}",
                            ha="center", va="bottom", fontsize=peak_label_fs, color="black")

        ax.set_title(overlay_title, fontsize=title_fs, fontweight='bold')
        ax.set_xlabel(x_label, fontsize=axis_label_fs)
        ax.set_ylabel("Normalized Intensity" if normalize else y_label, fontsize=axis_label_fs)
        ax.tick_params(axis='both', labelsize=tick_fs)
        if targets:
            legend_cols = max(1, min(3, int(np.ceil(len(targets) / 5.0))))
            legend_loc = 'upper center' if legend_cols > 1 else 'upper right'
            legend_anchor = (0.5, 1.02) if legend_cols > 1 else (0.995, 0.995)
            ax.legend(
                loc=legend_loc,
                bbox_to_anchor=legend_anchor,
                fontsize=legend_fs,
                frameon=False,
                ncol=legend_cols,
                handlelength=2.2,
                columnspacing=0.9,
                borderaxespad=0.2,
            )
        all_time_axes = []
        for target in targets:
            times, _ = _get_ms_trace_for_polarity(sample, target['polarity'])
            if times is not None and len(times) > 0:
                all_time_axes.append(times)
        if all_time_axes:
            max_end = max(float(times[-1]) for times in all_time_axes)
            if max_end > 0:
                ax.set_xlim(0.0, max_end)
        if global_y_max > 0:
            # Keep label numbers clearly below the top frame line.
            y_upper = global_y_max * 1.18
            if normalize:
                y_upper = max(1.12, y_upper)
            ax.set_ylim(0, y_upper)
        if not normalize:
            _apply_safe_scientific_y_format(ax, scilimits=(-2, 3))
        if show_grid:
            ax.grid(True, alpha=0.3)
    else:
        n_panels = max(1, len(targets))
        fig, axes = plt.subplots(n_panels, 1, figsize=(fig_width, max(fig_height, 2.8 * n_panels)))
        if n_panels == 1:
            axes = [axes]

        fig.suptitle(overlay_title, fontsize=title_fs, fontweight='bold')

        for i, target in enumerate(targets):
            mz = target['mz']
            polarity = target['polarity']
            eic = extract_eic(sample, mz, mz_window, ion_mode=polarity)
            times, _ = _get_ms_trace_for_polarity(sample, polarity)
            if eic is not None and times is not None:
                plot_data = smooth_data(eic, smoothing) if smoothing > 0 else eic
                if normalize and np.max(plot_data) > 0:
                    plot_data = plot_data / np.max(plot_data)

                axes[i].plot(
                    times,
                    plot_data,
                    color=config.EIC_COLORS[i % len(config.EIC_COLORS)],
                    linewidth=line_width,
                    label=f"m/z {mz:.2f}{' (-)' if polarity == 'negative' else ' (+)'}"
                )
                axes[i].set_xlabel(x_label)
                axes[i].set_ylabel("Normalized Intensity" if normalize else y_label)
                axes[i].xaxis.label.set_size(axis_label_fs)
                axes[i].yaxis.label.set_size(axis_label_fs)
                axes[i].tick_params(axis='both', labelsize=tick_fs)
                axes[i].legend(loc='upper right', fontsize=legend_fs, frameon=False)
                if len(times) > 0:
                    axes[i].set_xlim(0.0, float(times[-1]))
                local_y_max = float(np.max(plot_data)) if len(plot_data) > 0 else 0.0
                if local_y_max > 0:
                    # Keep label numbers clearly below the top frame line.
                    y_upper = local_y_max * 1.18
                    if normalize:
                        y_upper = max(1.12, y_upper)
                    axes[i].set_ylim(0, y_upper)
                if not normalize:
                    _apply_safe_scientific_y_format(axes[i], scilimits=(-2, 3))
                if show_grid:
                    axes[i].grid(True, alpha=0.3)

                regions = selected_peaks_by_mz.get(f"{mz:.4f}", [])
                for region in regions:
                    start = float(region.get("start", times[0]))
                    end = float(region.get("end", times[-1]))
                    number = region.get("number")
                    apex_time = float(region.get("apex_time", (start + end) / 2.0))
                    if end <= start:
                        continue
                    mask = (times >= start) & (times <= end)
                    if not np.any(mask):
                        continue
                    axes[i].fill_between(times[mask], 0, plot_data[mask], color="gray", alpha=0.22, linewidth=0, zorder=0)
                    if number is not None:
                        local_times = times[mask]
                        local_data = plot_data[mask]
                        if len(local_data) > 0:
                            peak_idx = int(np.argmax(local_data))
                            label_x = float(local_times[peak_idx])
                            label_y = float(local_data[peak_idx])
                        else:
                            label_x = apex_time
                            label_y = float(np.interp(apex_time, times, plot_data))
                        y_offset = 0.03 * max(1.0, float(np.max(plot_data)))
                        axes[i].text(label_x, label_y + y_offset, f"P{number}",
                                     ha="center", va="bottom", fontsize=peak_label_fs, color="black")
            axes[i].set_title(
                f"EIC m/z {mz:.2f} (±{mz_window}){' (-)' if polarity == 'negative' else ' (+)'}",
                fontsize=panel_title_fs,
                fontweight='bold'
            )

    plt.tight_layout()
    return fig


def export_figure(
    fig: matplotlib.figure.Figure,
    dpi: int = config.EXPORT_DPI,
    format: str = 'png',
    tight: bool = True,
    *,
    metadata: Optional[dict] = None,
) -> bytes:
    """
    Export figure to bytes in specified format with transparent background.

    Args:
        fig: Matplotlib Figure object
        dpi: Resolution in dots per inch
        format: Output format ('png', 'svg', 'pdf')

    Returns:
        Image/document as bytes
    """
    jpeg = format.lower() in {'jpg', 'jpeg'}
    fig.patch.set_facecolor('white' if jpeg else 'none')
    fig.patch.set_alpha(1.0 if jpeg else 0.0)
    for ax in fig.get_axes():
        ax.set_facecolor('none')
        ax.patch.set_alpha(0.0)
    buf = io.BytesIO()
    bbox_inches = 'tight' if tight else None
    fig.savefig(
        buf,
        format=format,
        dpi=dpi,
        bbox_inches=bbox_inches,
        facecolor='white' if jpeg else 'none',
        edgecolor='none',
        transparent=not jpeg,
        **({'pil_kwargs': {'quality': 95, 'subsampling': 0}} if jpeg else {}),
        **({'metadata': metadata} if metadata is not None else {}),
    )
    buf.seek(0)
    return buf.getvalue()


def export_figure_png(
    fig: matplotlib.figure.Figure,
    dpi: int = config.EXPORT_DPI,
    tight: bool = True,
) -> bytes:
    """Export figure to PNG bytes."""
    return export_figure(fig, dpi=dpi, format='png', tight=tight)


_SVG_NS = 'http://www.w3.org/2000/svg'
_XLINK_NS = 'http://www.w3.org/1999/xlink'


def _is_svg_font_glyph_id(value: Optional[str]) -> bool:
    if not value:
        return False
    return (
        value.startswith('Arial')
        or value.startswith('DejaVu')
        or value.startswith('Liberation')
        or value.startswith('STIX')
        or value.startswith('cm')
    )


def _expand_svg_font_uses(svg_bytes: bytes) -> bytes:
    """Replace Matplotlib font glyph <use> nodes with direct paths for editors."""
    try:
        ET.register_namespace('', _SVG_NS)
        ET.register_namespace('xlink', _XLINK_NS)
        root = ET.fromstring(svg_bytes)
    except Exception:
        return svg_bytes

    svg_path = f'{{{_SVG_NS}}}path'
    svg_use = f'{{{_SVG_NS}}}use'
    svg_group = f'{{{_SVG_NS}}}g'
    svg_defs = f'{{{_SVG_NS}}}defs'
    xlink_href = f'{{{_XLINK_NS}}}href'
    glyph_paths = {
        path.get('id'): path
        for path in root.iter(svg_path)
        if _is_svg_font_glyph_id(path.get('id'))
    }
    if not glyph_paths:
        return svg_bytes

    def replace_font_uses(parent: ET.Element) -> None:
        children = list(parent)
        for index, child in enumerate(children):
            if child.tag == svg_use:
                href = child.get(xlink_href) or child.get('href')
                glyph_id = href[1:] if href and href.startswith('#') else ''
                glyph = glyph_paths.get(glyph_id)
                if glyph is not None:
                    wrapper = ET.Element(svg_group)
                    transforms = []
                    x = child.get('x')
                    y = child.get('y')
                    if x is not None or y is not None:
                        transforms.append(f"translate({x or '0'} {y or '0'})")
                    use_transform = child.get('transform')
                    if use_transform:
                        transforms.append(use_transform)
                    if transforms:
                        wrapper.set('transform', ' '.join(transforms))

                    path = ET.Element(svg_path)
                    for attr in ('d', 'transform', 'style'):
                        value = glyph.get(attr)
                        if value is not None:
                            path.set(attr, value)
                    for attr, value in child.attrib.items():
                        if attr in {xlink_href, 'href', 'x', 'y', 'transform'}:
                            continue
                        path.set(attr, value)
                    wrapper.append(path)
                    parent[index] = wrapper
                    continue
            replace_font_uses(child)

    replace_font_uses(root)

    def prune_unused_font_defs(parent: ET.Element) -> None:
        for child in list(parent):
            if child.tag == svg_path and _is_svg_font_glyph_id(child.get('id')):
                parent.remove(child)
                continue
            prune_unused_font_defs(child)
            if child.tag == svg_defs and len(child) == 0:
                parent.remove(child)

    prune_unused_font_defs(root)
    try:
        return ET.tostring(root, encoding='utf-8', xml_declaration=True)
    except Exception:
        return svg_bytes


def _strip_svg_ids(element: ET.Element) -> None:
    element.attrib.pop('id', None)
    for child in list(element):
        _strip_svg_ids(child)


def _expand_svg_uses(svg_bytes: bytes) -> bytes:
    """Inline SVG <use> references so vector editors cannot mis-scale glyph defs."""
    try:
        ET.register_namespace('', _SVG_NS)
        ET.register_namespace('xlink', _XLINK_NS)
        root = ET.fromstring(svg_bytes)
    except Exception:
        return svg_bytes

    svg_use = f'{{{_SVG_NS}}}use'
    xlink_href = f'{{{_XLINK_NS}}}href'
    id_elements = {
        element_id: element
        for element in root.iter()
        for element_id in [element.get('id')]
        if element_id
    }
    if not id_elements:
        return svg_bytes

    def replace_uses(parent: ET.Element) -> None:
        children = list(parent)
        for index, child in enumerate(children):
            if child.tag == svg_use:
                href = child.get(xlink_href) or child.get('href')
                target_id = href[1:] if href and href.startswith('#') else ''
                target = id_elements.get(target_id)
                if target is not None:
                    clone = copy.deepcopy(target)
                    _strip_svg_ids(clone)

                    wrapper = ET.Element(f'{{{_SVG_NS}}}g')
                    transforms = []
                    x = child.get('x')
                    y = child.get('y')
                    if x is not None or y is not None:
                        transforms.append(f"translate({x or '0'} {y or '0'})")
                    use_transform = child.get('transform')
                    if use_transform:
                        transforms.append(use_transform)
                    if transforms:
                        wrapper.set('transform', ' '.join(transforms))

                    for attr, value in child.attrib.items():
                        if attr in {xlink_href, 'href', 'x', 'y', 'transform'}:
                            continue
                        wrapper.set(attr, value)
                    wrapper.append(clone)
                    parent[index] = wrapper
                    continue
            replace_uses(child)

    replace_uses(root)
    try:
        return ET.tostring(root, encoding='utf-8', xml_declaration=True)
    except Exception:
        return svg_bytes


def _find_pdftocairo() -> Optional[str]:
    candidates = [
        os.environ.get('LCMS_PDFTOCAIRO'),
        shutil.which('pdftocairo'),
        '/opt/homebrew/bin/pdftocairo',
        '/usr/local/bin/pdftocairo',
        '/usr/bin/pdftocairo',
        '/opt/local/bin/pdftocairo',
    ]
    seen: set[str] = set()
    for candidate in candidates:
        if not candidate:
            continue
        path = os.path.abspath(candidate)
        if path in seen:
            continue
        seen.add(path)
        if os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    return None


def _pdf_bytes_to_svg(pdf_bytes: bytes) -> Optional[bytes]:
    converter = _find_pdftocairo()
    if converter is None:
        return None

    try:
        with tempfile.TemporaryDirectory(prefix='lcms_pdf_svg_') as temp_dir:
            pdf_path = os.path.join(temp_dir, 'figure.pdf')
            svg_path = os.path.join(temp_dir, 'figure.svg')
            with open(pdf_path, 'wb') as file:
                file.write(pdf_bytes)
            result = subprocess.run(
                [converter, '-svg', pdf_path, svg_path],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=30,
                check=False,
            )
            if result.returncode != 0 or not os.path.exists(svg_path):
                return None
            with open(svg_path, 'rb') as file:
                svg_bytes = file.read()
    except Exception:
        return None

    if not svg_bytes:
        return None
    return _expand_svg_uses(svg_bytes)


def export_figure_svg(
    fig: matplotlib.figure.Figure,
    tight: bool = True,
    *,
    fonttype: str = 'none',
    expand_font_uses: bool = False,
) -> bytes:
    """Export figure to SVG bytes with transparent background."""
    fig.patch.set_facecolor('none')
    fig.patch.set_alpha(0.0)
    for ax in fig.get_axes():
        ax.set_facecolor('none')
        ax.patch.set_alpha(0.0)
    buf = io.BytesIO()
    bbox_inches = 'tight' if tight else None
    svg_fonttype = 'path' if str(fonttype).lower() == 'path' else 'none'
    with plt.rc_context({'svg.fonttype': svg_fonttype}):
        fig.savefig(
            buf,
            format='svg',
            bbox_inches=bbox_inches,
            facecolor='none',
            edgecolor='none',
            transparent=True,
    )
    buf.seek(0)
    svg_bytes = buf.getvalue()
    if expand_font_uses and svg_fonttype == 'path':
        svg_bytes = _expand_svg_font_uses(svg_bytes)
    return svg_bytes


def export_figure_pdf_matching_svg(
    fig: matplotlib.figure.Figure,
    dpi: int = config.EXPORT_DPI,
    tight: bool = True,
) -> bytes:
    """Export SVG by converting the PDF export so vector geometry matches PDF."""
    pdf_bytes = export_figure_pdf(fig, dpi=dpi, tight=tight)
    svg_bytes = _pdf_bytes_to_svg(pdf_bytes)
    if svg_bytes is not None:
        return svg_bytes
    return export_figure_svg(fig, tight=tight, fonttype='path', expand_font_uses=True)


def export_figure_pdf(
    fig: matplotlib.figure.Figure,
    dpi: int = config.EXPORT_DPI,
    tight: bool = True,
    *,
    metadata: Optional[dict] = None,
) -> bytes:
    """Export figure to PDF bytes."""
    return export_figure(fig, dpi=dpi, format='pdf', tight=tight, metadata=metadata)


def export_figure_to_file(fig: matplotlib.figure.Figure, filepath: str, dpi: int = config.EXPORT_DPI) -> None:
    """
    Export figure to file.

    Args:
        fig: Matplotlib Figure object
        filepath: Output file path
        dpi: Resolution in dots per inch
    """
    fig.savefig(filepath, dpi=dpi, bbox_inches='tight', facecolor='white')


def create_mass_spectrum_figure(mz: np.ndarray, intensity: np.ndarray,
                                 title: str = "Mass Spectrum",
                                 mz_range: tuple = None,
                                 highlight_peaks: list = None,
                                 deconv_results: list = None,
                                 style: dict = None) -> matplotlib.figure.Figure:
    """
    Create a mass spectrum figure with optional peak highlighting and deconvolution overlay.

    Args:
        mz: m/z array
        intensity: intensity array
        title: Figure title
        mz_range: Optional (min, max) to zoom
        highlight_peaks: List of m/z values to highlight
        deconv_results: Deconvolution results to overlay theoretical peaks
        style: Style settings dict

    Returns:
        Matplotlib Figure
    """
    style = style or {}
    fig_width = style.get('fig_width', 12)
    line_width = style.get('line_width', 0.8)
    show_grid = style.get('show_grid', True)

    if deconv_results:
        fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(fig_width, 8),
                                        gridspec_kw={'height_ratios': [2, 1]})
    else:
        fig, ax1 = plt.subplots(1, 1, figsize=(fig_width, 5))

    # Plot mass spectrum
    ax1.plot(mz, intensity, 'b-', linewidth=line_width)
    ax1.set_xlabel("m/z")
    ax1.set_ylabel("Intensity")
    ax1.set_title(title, fontweight='bold')

    if mz_range:
        ax1.set_xlim(mz_range)

    if show_grid:
        ax1.grid(True, alpha=0.3)

    _apply_safe_scientific_y_format(ax1, scilimits=(0, 0))

    # Highlight peaks if provided
    if highlight_peaks:
        for peak_mz in highlight_peaks:
            ax1.axvline(x=peak_mz, color='red', linestyle='--', alpha=0.5, linewidth=0.5)

    # Plot deconvoluted mass spectrum
    if deconv_results and len(deconv_results) > 0:
        masses = [r['mass'] for r in deconv_results]
        intensities = [r['intensity'] for r in deconv_results]

        # Normalize intensities
        max_int = max(intensities) if intensities else 1
        norm_intensities = [i / max_int * 100 for i in intensities]

        ax2.bar(masses, norm_intensities, width=50, color='green', alpha=0.7)
        ax2.set_xlabel("Deconvoluted Mass (Da)")
        ax2.set_ylabel("Relative Intensity (%)")
        ax2.set_title("Deconvoluted Mass Spectrum", fontweight='bold')

        if show_grid:
            ax2.grid(True, alpha=0.3)

        # Add mass labels with appropriate precision
        for component, mass, rel_int in zip(deconv_results, masses, norm_intensities):
            if rel_int > 10:  # Only label significant peaks
                label_text = _component_mass_label(component)
                ax2.annotate(label_text,
                           xy=(mass, rel_int),
                           xytext=(0, 5),
                           textcoords='offset points',
                           ha='center', fontsize=8)

    plt.tight_layout()
    return fig


def _plot_deconvoluted_masses_panel(
    ax_deconv,
    deconv_results: list,
    show_grid: bool = True,
    x_min_da: float = 1000.0,
    x_max_da: float = 50000.0,
    subtitle: Optional[str] = None,
    show_title: bool = True,
    show_obs_calc: bool = False,
    calc_mass_da=None,
    show_peak_labels: bool = True,
) -> None:
    """Render deconvoluted masses as a vertical-line spectrum on the given axis."""
    # Color palette for bars and labels
    bar_colors = ['#2ca02c', '#1f77b4', '#ff7f0e', '#d62728', '#9467bd',
                  '#8c564b', '#e377c2', '#7f7f7f', '#bcbd22', '#17becf']
    label_colors = ['#1a6b1a', '#0d4f8a', '#cc6600', '#a31d1d', '#6b4a91',
                    '#5c3a32', '#b8518f', '#4d4d4d', '#8a8b19', '#0f8a94']

    # User-configurable default display range (Da -> kDa for axis).
    x_min_kda = _coerce_finite_float(x_min_da, 1000.0) / 1000.0
    x_max_kda = _coerce_finite_float(x_max_da, 50000.0) / 1000.0
    if x_max_kda <= x_min_kda:
        x_min_kda, x_max_kda = 1.0, 50.0

    normalized_results = _normalize_deconvolution_export_results(deconv_results)

    if normalized_results:
        masses = [r['mass'] for r in normalized_results]
        intensities = [r['intensity'] for r in normalized_results]

        max_int = max(intensities) if intensities else 1
        if max_int <= 0:
            max_int = 1
        norm_intensities = [i / max_int * 100 for i in intensities]

        # Convert to kDa for x-axis
        masses_kda = [m / 1000 for m in masses]

        # Draw vertical lines (stem plot style) with different colors
        for i, (m_kda, intensity) in enumerate(zip(masses_kda, norm_intensities)):
            bar_color = bar_colors[i % len(bar_colors)]
            ax_deconv.vlines(x=m_kda, ymin=0, ymax=intensity, color=bar_color, linewidth=2)

        # Keep label spacing based on detected mass spread, but lock visible
        # x-axis to user-selected range.
        min_mass = min(masses_kda)
        max_mass = max(masses_kda)
        mass_range = max_mass - min_mass if max_mass > min_mass else max_mass * 0.1
        ax_deconv.set_xlim(x_min_kda, x_max_kda)
        # Relative intensity is normalized to 100%; keep axis at true range.
        ax_deconv.set_ylim(0, 100)

        # Add mass labels with side offsets and collision avoidance so labels
        # don't sit directly on top of bars.
        if not show_peak_labels:
            labeled_peaks = []  # skip label placement
        else:
            labeled_peaks = sorted(enumerate(zip(masses_kda, norm_intensities, masses)), key=lambda x: x[1][0])
        label_positions = []  # Track placed label anchors in data coordinates
        x_min, x_max = ax_deconv.get_xlim()
        y_top = ax_deconv.get_ylim()[1]

        # Keep labels close to bars; resolve most conflicts by moving upward.
        base_x_offset = max(mass_range * 0.008, 0.022)
        max_x_offset = max(mass_range * 0.024, 0.070)
        # Collision window includes approximate text width so labels do not
        # visually overlap even when anchor points are somewhat separated.
        x_collision = max(mass_range * 0.12, 0.30)
        y_collision = 8.0
        y_step = 7.0
        # Do not place label anchors on top of other bars.
        bar_avoid = max(mass_range * 0.006, 0.10)

        for sorted_idx, (orig_idx, (m_kda, intensity, mass_da)) in enumerate(labeled_peaks):
            label_text = _component_mass_label(normalized_results[orig_idx])
            if normalized_results[orig_idx].get('isotope_aware'):
                # Full-precision labels stay inside the fixed-size panel even
                # when zoomed to a few daltons; legacy offsets assume kDa spans.
                if orig_idx < 5:
                    ax_deconv.text(.98,.94-.13*orig_idx,label_text,transform=ax_deconv.transAxes,
                        ha='right',va='top',fontsize=5.5,color=label_colors[orig_idx % len(label_colors)],
                        bbox={'facecolor':'white','edgecolor':'none','alpha':.8,'pad':1})
                continue

            label_color = label_colors[orig_idx % len(label_colors)]

            # Prefer inward placement near edges; otherwise place toward
            # whichever side has more free horizontal space.
            edge_zone = 0.08 * (x_max - x_min)
            hard_edge = 1.15 * max_x_offset
            near_left_edge = m_kda <= x_min + max(edge_zone, hard_edge)
            near_right_edge = m_kda >= x_max - max(edge_zone, hard_edge)

            is_leftmost = (sorted_idx == 0)
            is_rightmost = (sorted_idx == len(labeled_peaks) - 1)

            if is_leftmost:
                preferred_side = 1
            elif is_rightmost:
                preferred_side = -1
            elif near_left_edge:
                preferred_side = 1
            elif near_right_edge:
                preferred_side = -1
            else:
                left_neighbors = [x for j, x in enumerate(masses_kda) if j != orig_idx and x < m_kda]
                right_neighbors = [x for j, x in enumerate(masses_kda) if j != orig_idx and x > m_kda]
                left_space = m_kda - (max(left_neighbors) if left_neighbors else x_min)
                right_space = (min(right_neighbors) if right_neighbors else x_max) - m_kda
                if left_space > right_space:
                    preferred_side = -1
                elif right_space > left_space:
                    preferred_side = 1
                else:
                    preferred_side = -1 if (sorted_idx % 2 == 0) else 1
            best_pos = None
            for tier in range(6):
                for side in (preferred_side, -preferred_side):
                    # First attempt uses preferred side only.
                    if tier == 0 and side != preferred_side:
                        continue

                    x_shift = min(base_x_offset * (1.0 + 0.12 * tier), max_x_offset)
                    cand_x = m_kda + side * x_shift
                    cand_y = intensity + 3.0 + y_step * tier

                    # Keep labels inside plot bounds with a small horizontal margin.
                    margin = max(base_x_offset * 0.35, 0.08)
                    cand_x = min(max(cand_x, x_min + margin), x_max - margin)
                    cand_y = min(cand_y, y_top - 2.0)

                    collides = False
                    for prev_x, prev_y in label_positions:
                        if abs(cand_x - prev_x) < x_collision and abs(cand_y - prev_y) < y_collision:
                            collides = True
                            break
                    if collides:
                        continue

                    # Keep label anchor away from other bar lines so text does
                    # not visually overlap unrelated peaks.
                    for j, other_x in enumerate(masses_kda):
                        if j == orig_idx:
                            continue
                        if abs(cand_x - other_x) < bar_avoid:
                            collides = True
                            break
                    if not collides:
                        best_pos = (cand_x, cand_y)
                        break
                if best_pos is not None:
                    break

            if best_pos is None:
                # Fallback: place near preferred side (not centered on bar).
                fallback_x = m_kda + preferred_side * max_x_offset
                fallback_x = min(max(fallback_x, x_min + base_x_offset), x_max - base_x_offset)
                best_pos = (fallback_x, min(intensity + 8.0, y_top - 2.0))

            label_x, label_y = best_pos

            # Force edge labels inward to avoid touching axes.
            near_left = m_kda <= x_min + hard_edge
            near_right = m_kda >= x_max - hard_edge
            if near_left:
                label_x = max(label_x, m_kda + base_x_offset)
            elif near_right:
                label_x = min(label_x, m_kda - base_x_offset)

            # If neighboring bars are very close, bias this label away from the
            # nearest neighbor so text does not visually overlap that bar.
            other_masses = [x for j, x in enumerate(masses_kda) if j != orig_idx]
            nearest_other = min(other_masses, key=lambda x: abs(x - m_kda)) if other_masses else None
            nearest_dist = abs(nearest_other - m_kda) if nearest_other is not None else float("inf")
            tight_cluster_thresh = max(mass_range * 0.015, 0.22)
            isolated_thresh = max(mass_range * 0.08, 0.80)
            force_center = False

            if nearest_dist > isolated_thresh and not (is_leftmost or is_rightmost):
                # Isolated bars read best with centered labels.
                label_x = m_kda
                force_center = True
            elif nearest_other is not None and nearest_dist < tight_cluster_thresh:
                if is_leftmost:
                    label_x = max(label_x, m_kda + 0.6 * base_x_offset)
                elif is_rightmost:
                    label_x = min(label_x, m_kda - 0.6 * base_x_offset)
                elif nearest_other < m_kda:
                    label_x = max(label_x, m_kda + 0.6 * base_x_offset)
                else:
                    label_x = min(label_x, m_kda - 0.6 * base_x_offset)

            label_positions.append((label_x, label_y))

            side = 0
            if label_x > m_kda:
                side = 1
            elif label_x < m_kda:
                side = -1

            if force_center:
                ha = 'center'
            elif side > 0:
                ha = 'left'
            elif side < 0:
                ha = 'right'
            else:
                ha = 'center'

            ax_deconv.annotate(
                label_text,
                (m_kda, intensity),
                xytext=(label_x, label_y),
                fontsize=6,
                ha=ha,
                va='bottom',
                color=label_color,
                fontweight='bold'
            )

        # Optional top-peak summary annotation for publication-style figures.
        # Place it to the right of the most intense peak without touching bars.
        if show_obs_calc and len(masses_kda) > 0 and calc_mass_da is not None:
            # Normalize calc_mass_da to a list
            if isinstance(calc_mass_da, (int, float)):
                calc_masses = [_coerce_finite_float(calc_mass_da, np.nan)]
            else:
                calc_masses = [_coerce_finite_float(m, np.nan) for m in calc_mass_da]
            calc_masses = [m for m in calc_masses if np.isfinite(m)]
            if not calc_masses:
                calc_masses = []

            if calc_masses:
                top_idx = int(np.argmax(norm_intensities))
                top_x = masses_kda[top_idx]
                top_y = float(norm_intensities[top_idx])
                x_span = max(1e-6, (x_max - x_min))
                ann_x = min(x_max - 0.02 * x_span, top_x + 0.04 * x_span)
                ann_y = min(108.0, max(24.0, top_y * 0.84))
                pt_offset = 20  # points to the right of label anchor

                row = 0
                for cm in calc_masses:
                    # Find best matching deconv result for this calc mass
                    match_idx = int(np.argmin([abs(m - cm) for m in masses]))
                    match_delta = abs(masses[match_idx] - cm)

                    calc_val = f"{cm:.1f}"
                    if match_delta <= 5.0:
                        obs_val = _component_mass_label(normalized_results[match_idx], 1)
                        obs_color = label_colors[match_idx % len(label_colors)]
                    else:
                        obs_val = "—"
                        obs_color = "#888"

                    for lbl, val, lbl_color, val_color in [
                        ("calc:", calc_val, "black", "black"),
                        ("obs:",  obs_val,  "black", obs_color),
                    ]:
                        row_y = ann_y - row * 8.0
                        ax_deconv.text(ann_x, row_y, lbl, ha='left', va='bottom',
                                       fontsize=8, fontweight='bold', color=lbl_color)
                        ax_deconv.annotate(val, xy=(ann_x, row_y),
                                           xytext=(pt_offset, 0), textcoords='offset points',
                                           ha='left', va='bottom',
                                           fontsize=8, fontweight='bold', color=val_color)
                        row += 1

        ax_deconv.set_xlabel("Mass (kDa)")
        ax_deconv.set_ylabel("Relative Intensity (%)")
        if show_title:
            title_y = 1.08 if subtitle else 1.03
            ax_deconv.set_title("Deconvoluted Masses", fontweight='bold', y=title_y)
        if subtitle:
            sub_y = 1.02 if show_title else 1.03
            ax_deconv.text(
                0.5, sub_y, subtitle,
                transform=ax_deconv.transAxes,
                ha='center', va='bottom',
                fontsize=7, fontweight='normal'
            )

        if show_grid:
            ax_deconv.grid(True, alpha=0.3)
        # Publication-style framing: keep only left and bottom axes.
        ax_deconv.spines['top'].set_visible(False)
        ax_deconv.spines['right'].set_visible(False)
    else:
        ax_deconv.text(0.5, 0.5, "No masses detected", ha='center', va='center', transform=ax_deconv.transAxes)
        if show_title:
            title_y = 1.08 if subtitle else 1.03
            ax_deconv.set_title("Deconvoluted Masses", fontweight='bold', y=title_y)
        if subtitle:
            sub_y = 1.02 if show_title else 1.03
            ax_deconv.text(
                0.5, sub_y, subtitle,
                transform=ax_deconv.transAxes,
                ha='center', va='bottom',
                fontsize=7, fontweight='normal'
            )
        ax_deconv.set_xlim(x_min_kda, x_max_kda)
        ax_deconv.set_ylim(0, 120)
        ax_deconv.spines['top'].set_visible(False)
        ax_deconv.spines['right'].set_visible(False)


def _plot_deconvoluted_component_inset(
    ax,
    component: Optional[dict],
    spectrum: Optional[dict] = None,
) -> None:
    """Render a selected component's observed ion ladder as a compact inset."""
    normalized = _normalize_deconvolution_component(component)
    if not normalized or not normalized.get('ion_mzs'):
        ax.text(0.5, 0.5, "No ion inset", ha='center', va='center', transform=ax.transAxes, fontsize=6)
        ax.set_axis_off()
        return

    mzs = np.asarray(normalized['ion_mzs'], dtype=float)
    intensities = np.asarray(normalized['ion_intensities'], dtype=float)
    charges = normalized.get('ion_charges', [])
    max_intensity = float(np.max(intensities)) if intensities.size > 0 else 0.0
    if max_intensity <= 0:
        max_intensity = 1.0
    relative = (intensities / max_intensity) * 100.0

    bar_color = '#2ca02c'
    label_color = '#1a6b1a'
    mz_min = float(np.min(mzs))
    mz_max = float(np.max(mzs))
    mz_span = max(1.0, mz_max - mz_min)
    mz_margin = max(0.6, mz_span * 0.08)
    x_min = mz_min - mz_margin
    x_max = mz_max + mz_margin

    normalized_spectrum = _normalize_spectrum_payload(spectrum)
    if normalized_spectrum is not None:
        spectrum_mz = normalized_spectrum['mz']
        spectrum_intensity = normalized_spectrum['intensities']
        mask = (spectrum_mz >= x_min) & (spectrum_mz <= x_max)
        if np.any(mask):
            local_mz = spectrum_mz[mask]
            local_intensity = spectrum_intensity[mask]
            local_max = float(np.max(local_intensity)) if local_intensity.size > 0 else 0.0
            if local_max > 0:
                local_relative = (local_intensity / local_max) * 100.0
                ax.plot(local_mz, local_relative, color='#c9c9c9', linewidth=0.8, zorder=1)

    for mz_val, rel_intensity, charge in zip(mzs, relative, charges):
        ax.vlines(mz_val, 0, rel_intensity, color=bar_color, linewidth=1.3, zorder=2)
        if charge:
            ax.annotate(
                f"z={charge}",
                xy=(mz_val, rel_intensity),
                xytext=(0, 2),
                textcoords='offset points',
                ha='center',
                va='bottom',
                fontsize=5,
                color=label_color,
                fontweight='bold',
                zorder=3,
            )

    ax.set_xlim(x_min, x_max)
    ax.set_ylim(0, 105)
    mass_label = _component_mass_label(normalized, 1)
    ax.set_title(f"{mass_label} Da ions", fontsize=6.5, fontweight='bold', pad=2)
    ax.set_xlabel("m/z", fontsize=6)
    ax.tick_params(axis='both', labelsize=5.5, length=3)
    ax.grid(False)
    ax.spines['top'].set_visible(False)
    ax.spines['right'].set_visible(False)


def _gaussian_smooth_profile(y: np.ndarray, sigma_bins: float) -> np.ndarray:
    if y.size == 0 or not np.isfinite(float(sigma_bins)) or sigma_bins <= 0.0:
        return y
    radius = max(1, int(np.ceil(float(sigma_bins) * 4.0)))
    offsets = np.arange(-radius, radius + 1, dtype=float)
    kernel = np.exp(-0.5 * (offsets / float(sigma_bins)) ** 2)
    kernel_sum = float(np.sum(kernel))
    if kernel_sum <= 0.0:
        return y
    kernel /= kernel_sum
    return np.convolve(y, kernel, mode='same')


def _build_dense_zero_charge_profile(
    mz_values,
    intensity_values,
    mass_min_da: float,
    mass_max_da: float,
    min_charge: int,
    max_charge: int,
    use_monoisotopic: bool,
    bin_da: float,
    smooth_sigma_da: float,
) -> tuple[np.ndarray, np.ndarray]:
    mz_arr = np.asarray(mz_values if mz_values is not None else [], dtype=float)
    intensity_arr = np.asarray(intensity_values if intensity_values is not None else [], dtype=float)
    if mz_arr.size == 0 or intensity_arr.size == 0:
        return np.array([], dtype=float), np.array([], dtype=float)

    valid = np.isfinite(mz_arr) & np.isfinite(intensity_arr) & (intensity_arr > 0.0)
    mz_arr = mz_arr[valid]
    intensity_arr = intensity_arr[valid]
    if mz_arr.size == 0:
        return np.array([], dtype=float), np.array([], dtype=float)

    mass_min = float(min(mass_min_da, mass_max_da))
    mass_max = float(max(mass_min_da, mass_max_da))
    if not np.isfinite(mass_min) or not np.isfinite(mass_max) or mass_max <= mass_min:
        return np.array([], dtype=float), np.array([], dtype=float)

    bin_width = max(0.01, _coerce_finite_float(bin_da, 0.1))
    sigma_da = max(0.0, _coerce_finite_float(smooth_sigma_da, 2.0))
    charge_low = max(1, int(min(min_charge, max_charge)))
    charge_high = max(charge_low, int(max(min_charge, max_charge)))
    proton_mass = 1.007276 if use_monoisotopic else 1.00784

    edges = np.arange(mass_min, mass_max + bin_width, bin_width, dtype=float)
    if edges.size < 2:
        edges = np.array([mass_min, mass_max], dtype=float)
    raw_profile = np.zeros(edges.size - 1, dtype=float)

    for charge in range(charge_low, charge_high + 1):
        masses = (mz_arr - proton_mass) * float(charge)
        in_window = (masses >= mass_min) & (masses <= mass_max)
        if not np.any(in_window):
            continue
        weights = intensity_arr[in_window] / float(charge)
        raw_profile += np.histogram(masses[in_window], bins=edges, weights=weights)[0]

    centers = edges[:-1] + (bin_width / 2.0)
    sigma_bins = sigma_da / bin_width if bin_width > 0 else 0.0
    smooth_profile = _gaussian_smooth_profile(raw_profile, sigma_bins)
    return centers, smooth_profile


def _dense_profile_label_peaks(x_da, y_profile, mass_range, main_mass=None, assigned_masses=None, stick_assignments=False):
    """Find prominent profile maxima, not new fitted/identified components.

    Match the interactive view's 4% height / 2% local prominence rules and
    8 Da neighbourhood. Labels never change or smooth the profile arrays.
    """
    from scipy.signal import find_peaks
    x, y = np.asarray(x_da, dtype=float), np.asarray(y_profile, dtype=float)
    if len(x) < 3 or len(x) != len(y):
        return []
    visible = (x >= mass_range[0]) & (x <= mass_range[1]) & np.isfinite(y)
    maximum = float(np.max(y[visible])) if np.any(visible) else 0.
    if maximum <= 0:
        return []
    spacing = max(.01, float(np.median(np.diff(x))))
    radius = max(1, int(np.ceil(8. / spacing)))
    indices, _ = find_peaks(y, height=maximum * .04, prominence=maximum * .02,
                            wlen=2 * radius + 1)
    peaks = [{'mass': float(x[i]), 'intensity': float(y[i]), 'main': False}
             for i in indices if visible[i]]
    if assigned_masses is not None:
        peaks = [{'mass':float(m), 'intensity':float(np.interp(m, x, y)), 'main':False}
                 for m in assigned_masses if np.isfinite(m) and mass_range[0] <= m <= mass_range[1]
                 and np.interp(m, x, y) >= maximum*.04]
        if stick_assignments:
            peaks=[]
            ordered=sorted(m for m in assigned_masses if np.isfinite(m))
            for n,m in enumerate(ordered):
                width=max(2.,m*.0005)
                left=max(m-width,(ordered[n-1]+m)/2 if n else m-width)
                right=min(m+width,(ordered[n+1]+m)/2 if n+1<len(ordered) else m+width)
                indices=np.flatnonzero(visible & (x>=left) & (x<=right))
                if len(indices):
                    i=indices[np.argmax(y[indices])]
                    if y[i]>=maximum*.04:
                        peaks.append({'mass':float(x[i]),'label_mass':float(m),'intensity':float(y[i]),'main':False})
    main_mass = _coerce_finite_float(main_mass, np.nan)
    if peaks:
        if np.isfinite(main_mass):
            nearest = min(peaks, key=lambda p: abs(p.get('label_mass',p['mass']) - main_mass))
            if abs(nearest.get('label_mass',nearest['mass']) - main_mass) <= max(10., main_mass * .0005):
                nearest['main'] = True
        else:
            max(peaks, key=lambda p: p['intensity'])['main'] = True
    return sorted(peaks, key=lambda p: (not p['main'], -p['intensity']))


def _annotate_dense_profile_peaks(ax, x_da, y_profile, main_mass=None, assigned_masses=None, stick_assignments=False):
    """Place editable two-decimal Da labels with non-colliding leader lines.

    Work in display coordinates for physical text spacing, then store anchors
    in axes coordinates so changing PDF DPI does not move labels. At most 12
    prominent peaks are labelled; crowded labels are omitted, never the data.
    """
    from matplotlib.font_manager import FontProperties
    from matplotlib.transforms import Bbox
    from matplotlib.path import Path as MplPath

    xlim = ax.get_xlim()
    peaks = _dense_profile_label_peaks(x_da, y_profile, [v * 1000 for v in xlim], main_mass, assigned_masses, stick_assignments)
    if not peaks:
        return []
    fig = ax.figure
    fig.canvas.draw()
    renderer = fig.canvas.get_renderer()
    bounds = ax.get_window_extent(renderer)
    pad = fig.dpi / 72. * 2.
    curve_xy = ax.transData.transform(np.column_stack((np.asarray(x_da) / 1000., y_profile)))
    occupied, annotations = [], []

    def crosses(a, b):
        def orient(p, q, r):
            return (q[0]-p[0])*(r[1]-p[1]) - (q[1]-p[1])*(r[0]-p[0])
        p, q = a; r, s = b
        return orient(p, q, r)*orient(p, q, s) < 0 and orient(r, s, p)*orient(r, s, q) < 0

    for peak in peaks:
        if len(annotations) >= 12:
            break
        label = f"{peak.get('label_mass',peak['mass']):,.2f} Da"
        weight = 'bold' if peak['main'] else 'normal'
        font = FontProperties(size=6, weight=weight)
        width, height, descent = renderer.get_text_width_height_descent(label, font, False)
        width += 2 * pad
        height = max(height + descent, fig.dpi / 72. * 6) + 2 * pad
        if width + 2 * pad > bounds.width or height + 2 * pad > bounds.height:
            continue
        origin = ax.transData.transform((peak['mass'] / 1000., peak['intensity']))
        placement = None
        for lane in range(10):
            cy = origin[1] + height / 2 + 2 * pad + lane * (height + pad)
            if cy + height / 2 > bounds.y1 - pad:
                break
            for shift in [0., .65, -.65, 1.3, -1.3, 1.95, -1.95]:
                cx = np.clip(origin[0] + shift * width,
                             bounds.x0 + width / 2 + pad, bounds.x1 - width / 2 - pad)
                box = Bbox.from_bounds(cx-width/2, cy-height/2, width, height)
                line = (origin, (cx, cy))
                path = MplPath(line)
                if any(box.overlaps(old['box'].padded(pad))
                       or path.intersects_bbox(old['box'].padded(pad), filled=False)
                       or MplPath(old['line']).intersects_bbox(box.padded(pad), filled=False)
                       or crosses(line, old['line']) for old in occupied):
                    continue
                lo = np.searchsorted(curve_xy[:, 0], box.x0-pad)
                hi = np.searchsorted(curve_xy[:, 0], box.x1+pad, side='right')
                if np.any((curve_xy[lo:hi, 1] >= box.y0-pad) & (curve_xy[lo:hi, 1] <= box.y1+pad)):
                    continue
                placement = (cx, cy, box, line)
                break
            if placement is not None:
                break
        if placement is None:
            continue
        cx, cy, box, line = placement
        anchor = ax.transAxes.inverted().transform((cx, cy))
        annotation = ax.annotate(label, xy=(peak['mass']/1000., peak['intensity']),
            xytext=anchor, textcoords='axes fraction', ha='center', va='center',
            fontsize=6, fontweight=weight, color='#215caf' if peak['main'] else '#222222',
            arrowprops={'arrowstyle': '-', 'color': '#777777', 'linewidth': .5,
                        'shrinkA': 2, 'shrinkB': 0},
            bbox={'facecolor': 'white', 'edgecolor': 'none', 'alpha': .85, 'pad': 1},
            annotation_clip=True)
        annotations.append(annotation)
        occupied.append({'box': box, 'line': line})
    return annotations


def create_dense_deconvoluted_mass_profile_figure(
    sample_name: str,
    spectrum: Optional[dict],
    style: Optional[dict] = None,
) -> matplotlib.figure.Figure:
    """Create a dense zero-charge mass profile using deconvolution export styling."""
    style = style or {}
    base_fig_width = max(1.0, _coerce_finite_float(style.get('fig_width', 8), 8.0))
    panel_width_in, panel_height_in = _get_deconvolution_panel_dimensions(base_fig_width)
    fig, ax = plt.subplots(1, 1, figsize=(panel_width_in, panel_height_in))

    x_min_da = _coerce_finite_float(style.get('deconv_x_min_da', 1000.0), 1000.0)
    x_max_da = _coerce_finite_float(style.get('deconv_x_max_da', 50000.0), 50000.0)
    if x_max_da <= x_min_da:
        x_min_da, x_max_da = 1000.0, 50000.0

    mz_values = spectrum.get('mz') if isinstance(spectrum, dict) else []
    intensity_values = spectrum.get('intensities') if isinstance(spectrum, dict) else []
    isotope_profile = spectrum.get('isotope_profile') if isinstance(spectrum, dict) else None
    fitted_profile = spectrum.get('fitted_profile') if isinstance(spectrum, dict) else None
    if isinstance(fitted_profile, dict):
        x_da = np.asarray(fitted_profile.get('mass', []), dtype=float)
        y_profile = np.asarray(fitted_profile.get('intensity', []), dtype=float)
        if (x_da.ndim != 1 or y_profile.shape != x_da.shape or len(x_da) > 40000
                or not np.isfinite(x_da).all() or not np.isfinite(y_profile).all()
                or np.any(y_profile < 0) or np.any(np.diff(x_da) <= 0)):
            raise ValueError('Invalid experimental fitted profile')
        bounds = fitted_profile.get('range', [])
        if len(bounds) != 2 or not np.isfinite(bounds).all() or bounds[1] <= bounds[0]:
            raise ValueError('Invalid fitted-profile range')
        x_min_da, x_max_da = map(float, bounds)
    else:
        x_da, y_profile = (np.array([p['mass'] for p in isotope_profile],dtype=float),
                       np.array([p['intensity'] for p in isotope_profile],dtype=float)) if isinstance(isotope_profile,list) else _build_dense_zero_charge_profile(
        mz_values,
        intensity_values,
        x_min_da,
        x_max_da,
        int(_coerce_finite_float(style.get('deconv_profile_min_charge', 1), 1)),
        int(_coerce_finite_float(style.get('deconv_profile_max_charge', 50), 50)),
        _coerce_bool(style.get('deconv_profile_use_monoisotopic', False), False),
        _coerce_finite_float(style.get('deconv_profile_bin_da', 0.1), 0.1),
        _coerce_finite_float(style.get('deconv_profile_smooth_sigma_da', 2.0), 2.0),
    )

    y_norm = np.array([], dtype=float)
    if x_da.size > 0 and y_profile.size > 0 and np.max(y_profile) > 0:
        y_norm = (y_profile / float(np.max(y_profile))) * 100.0
        if isinstance(isotope_profile,list):
            ax.vlines(x_da,0,y_norm,color='black',linewidth=max(.5,_coerce_finite_float(style.get('line_width',.8),.8)))
        elif isinstance(fitted_profile,dict) and fitted_profile.get('sticks'):
            ax.vlines(x_da/1000.,0,y_norm,color='black',linewidth=max(.5,_coerce_finite_float(style.get('line_width',.8),.8)))
        else:
            ax.plot(x_da / 1000.0,y_norm,color='black',linewidth=max(.5,_coerce_finite_float(style.get('line_width',.8),.8)))
    else:
        ax.text(0.5, 0.5, "No masses detected", ha='center', va='center', transform=ax.transAxes)

    show_title = _coerce_bool(style.get('deconv_show_title', True), True)
    show_subtitle = _coerce_bool(style.get('deconv_show_subtitle', True), True)
    subtitle = (sample_name[:-2] if sample_name.lower().endswith(".d") else sample_name) if show_subtitle else None

    divisor = 1 if isinstance(isotope_profile,list) else 1000.
    ax.set_xlim(x_min_da / divisor, x_max_da / divisor)
    ax.set_ylim(0, 100)
    ax.set_xlabel("Neutral mass (Da)" if isinstance(isotope_profile,list) else "Mass (kDa)")
    if isinstance(isotope_profile,list):
        from matplotlib.ticker import MaxNLocator
        ax.ticklabel_format(axis='x',style='plain',useOffset=False)
        ax.xaxis.set_major_locator(MaxNLocator(nbins=3))
    ax.set_ylabel("Relative Intensity (%)")
    if show_title:
        title_y = 1.08 if subtitle else 1.03
        ax.set_title(("Charge-assigned centroid masses" if fitted_profile.get('sticks') else "Charge-constrained profile" if fitted_profile.get('method') == 'charge-profile' else "Experimental profile fit") if isinstance(fitted_profile,dict) else "Measured isotopes" if isinstance(isotope_profile,list) else "Deconvoluted Masses", fontweight='bold', y=title_y)
    if subtitle:
        sub_y = 1.02 if show_title else 1.03
        ax.text(
            0.5, sub_y, subtitle,
            transform=ax.transAxes,
            ha='center', va='bottom',
            fontsize=7, fontweight='normal'
        )
    ax.grid(False)
    ax.spines['top'].set_visible(False)
    ax.spines['right'].set_visible(False)
    _apply_locked_deconvolution_export_layout(fig)
    if not isinstance(isotope_profile, list) and y_norm.size and _coerce_bool(style.get('deconv_show_peak_labels', True), True):
        # Extra vertical room is presentation only. Keep all original bins,
        # normalization, smoothing, calculation limits and PDF axis dimensions.
        ax.set_ylim(0, 130)
        _annotate_dense_profile_peaks(ax, x_da, y_norm, style.get('deconv_profile_selected_mass'),
            fitted_profile.get('component_masses') if isinstance(fitted_profile,dict) and fitted_profile.get('method') == 'charge-profile' else None,
            bool(fitted_profile.get('sticks')) if isinstance(fitted_profile,dict) else False)
    return fig


def _normalize_time_change_trace_payload(traces: list) -> list[dict]:
    """Normalize time-change overlay traces for export rendering."""
    normalized: list[dict] = []
    for index, trace in enumerate(traces or []):
        if not isinstance(trace, dict):
            continue
        raw_x = trace.get('x')
        if raw_x is None:
            raw_x = trace.get('mz')
        if raw_x is None:
            raw_x = trace.get('times')
        raw_y = trace.get('intensities')
        if raw_y is None:
            raw_y = trace.get('y')

        try:
            x_count = len(raw_x) if raw_x is not None else 0
            y_count = len(raw_y) if raw_y is not None else 0
            count = min(x_count, y_count)
        except Exception:
            count = 0
            x_count = y_count = 0
        sd_values = time_change_sd_values(trace, x_count, y_count)
        if count <= 0:
            continue

        x_values = np.asarray(list(raw_x)[:count], dtype=float)
        y_values = np.asarray(list(raw_y)[:count], dtype=float)
        if sd_values is not None and (x_values.ndim != 1 or y_values.ndim != 1):
            raise ValueError('Time Change coordinates and intensities with SD must be one-dimensional lists')
        finite_mask = np.isfinite(x_values) & np.isfinite(y_values)
        if not np.any(finite_mask):
            continue

        x_values = x_values[finite_mask]
        y_values = y_values[finite_mask]
        if sd_values is not None:
            sd_values = sd_values[finite_mask]
        if x_values.size == 0:
            continue

        order = np.argsort(x_values)
        label = str(trace.get('label') or trace.get('name') or f"Trace {index + 1}")
        normalized.append({
            'label': label,
            'x': x_values[order],
            'y': y_values[order],
            'sd': None if sd_values is None else sd_values[order],
        })
    return normalized


def create_single_chromatogram_export_figure(
    prepared: dict, sample_name: str = '', style: Optional[dict] = None,
) -> matplotlib.figure.Figure:
    """Fixed Deconvolution axes, optionally wider, with identical text sizes."""
    style = style or {}
    base_width = min(30., max(1., _coerce_finite_float(style.get('fig_width'), 6.)))
    panel_width, panel_height = _get_deconvolution_panel_dimensions(base_width)
    fig, ax = plt.subplots(figsize=(panel_width, panel_height))
    _apply_locked_deconvolution_export_layout(fig)
    left, bottom, width, height = ax.get_position().bounds
    left_in, bottom_in = left*panel_width, bottom*panel_height
    width_multiplier = min(4., max(1., _coerce_finite_float(style.get('x_axis_width_multiplier'), 2.)))
    width_in, height_in = width_multiplier*width*panel_width, height*panel_height
    canvas_width = panel_width + (width_multiplier-1)*width*panel_width

    def position_axes():
        fw, fh = fig.get_size_inches()
        ax.set_position([left_in/fw, bottom_in/fh, width_in/fw, height_in/fh])

    fig.set_size_inches(canvas_width, panel_height, forward=True)
    position_axes()
    line_width = max(.1, _coerce_finite_float(style.get('line_width'), .8))
    traces = prepared['traces']
    for trace in traces:
        ax.plot(trace['times'], trace['intensities'], label=trace['label'],
                color=trace['color'], linewidth=line_width, rasterized=False)
    all_times = np.concatenate([trace['times'] for trace in traces])
    _set_chrom_xlim(ax, all_times)
    window = style.get('selection_window')
    if isinstance(window, dict):
        start = _coerce_finite_float(window.get('start'), np.nan)
        end = _coerce_finite_float(window.get('end'), np.nan)
        if np.isfinite(start) and np.isfinite(end) and end > start:
            ax.axvspan(start, end, facecolor='#ffd700', alpha=.25, zorder=0)
    ax.set_xlabel('Elution time (min)')
    ax.set_ylabel(prepared['y_label'])
    ax.ticklabel_format(axis='y', style='scientific', scilimits=(-2, 3), useMathText=False)
    ax.ticklabel_format(axis='x', style='plain', useOffset=False)
    if _coerce_bool(style.get('show_grid'), False):
        ax.grid(True, alpha=.3)
    else:
        ax.grid(False)
    ax.spines[['top', 'right']].set_visible(False)
    if len(traces) > 1:
        ax.legend(loc='upper left', bbox_to_anchor=(1.02, 1.), frameon=False,
                  fontsize=7, ncol=max(1, int(np.ceil(len(traces)/10))))
    subtitle_lines = 0
    if sample_name and _coerce_bool(style.get('deconv_show_subtitle'), True):
        wrap_width = max(15, int(width_in*72/(7*.53)))
        subtitle = textwrap.fill(sample_name, width=wrap_width)
        subtitle_lines = subtitle.count('\n') + 1
        ax.text(.5, 1.02, subtitle, transform=ax.transAxes, ha='center', va='bottom',
                fontsize=7, parse_math=False)
    if _coerce_bool(style.get('deconv_show_title'), True):
        wrap_width = max(15, int(width_in*72/(9*.55)))
        title = textwrap.fill(prepared['title'], width=wrap_width)
        title_y = (1.08 if subtitle_lines else 1.03) + max(0, subtitle_lines-1)*8.4/72/height_in
        ax.set_title(title, fontweight='bold', y=title_y, va='bottom', parse_math=False)
    # Enlarge margins for long captions/legends while keeping the physical axes
    # unchanged. tight_layout/bbox='tight' would silently change that contract.
    for _ in range(3):
        fig.canvas.draw()
        bounds = ax.get_tightbbox(fig.canvas.get_renderer()).transformed(fig.dpi_scale_trans.inverted())
        fw, fh = fig.get_size_inches()
        extra_left, extra_bottom = max(0., .04-bounds.x0), max(0., .04-bounds.y0)
        extra_right, extra_top = max(0., bounds.x1+.04-fw), max(0., bounds.y1+.04-fh)
        if max(extra_left, extra_bottom, extra_right, extra_top) < .001:
            break
        left_in += extra_left
        bottom_in += extra_bottom
        fig.set_size_inches(fw+extra_left+extra_right, fh+extra_bottom+extra_top, forward=True)
        position_axes()
    return fig


def create_uv_area_export_figure(
    times: list,
    intensities: list,
    areas: Optional[list] = None,
    sample_name: str = "Sample",
    wavelength: Optional[float] = None,
    style: Optional[dict] = None,
) -> matplotlib.figure.Figure:
    """Create a UV-area PDF with the same fixed axis box and fonts as Time Change."""
    style = style or {}
    normalized = _normalize_time_change_trace_payload([{
        'label': sample_name,
        'x': times,
        'intensities': intensities,
    }])

    base_fig_width = max(1.0, _coerce_finite_float(style.get('fig_width', 8), 8.0))
    panel_width_in, panel_height_in = _get_deconvolution_panel_dimensions(base_fig_width)
    x_axis_width_multiplier = max(1.0, _coerce_finite_float(style.get('x_axis_width_multiplier', 2.0), 2.0))
    plot_area_width_in = panel_width_in * x_axis_width_multiplier
    fig, ax = plt.subplots(1, 1, figsize=(plot_area_width_in, panel_height_in))
    _apply_time_change_export_layout(fig, plot_area_width_in, panel_height_in)

    if normalized:
        x_values = normalized[0]['x']
        y_values = normalized[0]['y']
        line_width = max(0.5, _coerce_finite_float(style.get('line_width', 0.8), 0.8))
        ax.plot(x_values, y_values, color='#1f77b4', linewidth=line_width)

        colors = ['#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b',
                  '#e377c2', '#7f7f7f', '#bcbd22', '#17becf']
        for index, area in enumerate(areas or []):
            if not isinstance(area, dict) or area.get('selected', True) is False:
                continue
            start = _coerce_finite_float(area.get('start'), np.nan)
            end = _coerce_finite_float(area.get('end'), np.nan)
            if not np.isfinite(start) or not np.isfinite(end) or end <= start:
                continue
            start = max(float(x_values[0]), start)
            end = min(float(x_values[-1]), end)
            if end <= start:
                continue

            inner_mask = (x_values > start) & (x_values < end)
            window_x = np.concatenate(([start], x_values[inner_mask], [end]))
            window_y = np.interp(window_x, x_values, y_values)
            baseline_start = float(np.interp(start, x_values, y_values))
            baseline_end = float(np.interp(end, x_values, y_values))
            baseline_y = baseline_start + (
                (baseline_end - baseline_start) * ((window_x - start) / (end - start))
            )
            upper_y = np.maximum(window_y, baseline_y)
            color = colors[index % len(colors)]
            area_value = _coerce_finite_float(area.get('area'), np.nan)
            label = f"Area {index + 1}"
            if np.isfinite(area_value):
                label += f" ({area_value:.2e})"
            ax.plot(window_x, baseline_y, color=color, linewidth=0.8, linestyle=':')
            ax.fill_between(window_x, baseline_y, upper_y, color=color, alpha=0.28, label=label)

        _set_chrom_xlim(ax, x_values)
    else:
        ax.text(0.5, 0.5, "No UV data", ha='center', va='center', transform=ax.transAxes)

    wavelength_value = _coerce_finite_float(wavelength, np.nan)
    wavelength_label = f" {wavelength_value:.0f} nm" if np.isfinite(wavelength_value) else ""
    ax.set_xlabel("Time (min)")
    ax.set_ylabel("Absorbance (mAU)")
    if _coerce_bool(style.get('show_title', True), True):
        clean_sample_name = str(sample_name or 'Sample')
        if clean_sample_name.lower().endswith('.d'):
            clean_sample_name = clean_sample_name[:-2]
        ax.set_title(f"UV{wavelength_label} Area — {clean_sample_name}", fontweight='bold', y=1.03)
    handles, labels = ax.get_legend_handles_labels()
    if handles:
        ax.legend(handles, labels, loc='upper right', fontsize=7, frameon=False)
    if _coerce_bool(style.get('show_grid', False), False):
        ax.grid(True, alpha=0.3)
    else:
        ax.grid(False)
    ax.spines['top'].set_visible(False)
    ax.spines['right'].set_visible(False)
    _apply_time_change_export_layout(fig, plot_area_width_in, panel_height_in)
    return fig


def create_time_change_offset_figure(
    traces: list,
    style: Optional[dict] = None,
) -> matplotlib.figure.Figure:
    """Create the Time Change diagonal offset export with deconvolution panel sizing."""
    style = style or {}
    y_limits = []
    for field in ('y_min', 'y_max'):
        value = style.get(field)
        if value is None or (isinstance(value, str) and not value.strip()):
            y_limits.append(None)
            continue
        try:
            limit = float(value)
        except (TypeError, ValueError, OverflowError) as exc:
            raise ValueError(f'{field} must be a finite number or blank') from exc
        if isinstance(value, bool) or not np.isfinite(limit):
            raise ValueError(f'{field} must be a finite number or blank')
        y_limits.append(limit)
    y_min, y_max = y_limits
    if y_min is not None and y_max is not None and y_min >= y_max:
        raise ValueError('Y-axis minimum must be less than its maximum')
    base_fig_width = max(1.0, _coerce_finite_float(style.get('fig_width', 8), 8.0))
    panel_width_in, panel_height_in = _get_deconvolution_panel_dimensions(base_fig_width)
    x_axis_width_multiplier = max(1.0, _coerce_finite_float(style.get('x_axis_width_multiplier', 2.0), 2.0))
    normalized_traces = _normalize_time_change_trace_payload(traces)
    trace_labels = _coerce_bool(style.get('trace_labels', False), False)
    legend_font_size = max(5.0, _coerce_finite_float(style.get('legend_font_size'), 7.0))
    plot_area_width_in = panel_width_in * x_axis_width_multiplier
    left_in, _bottom_in, axis_width_in, axis_height_in = _get_time_change_axis_box_inches(
        plot_area_width_in,
        panel_height_in,
    )
    default_legend_max_rows = _get_time_change_legend_max_rows(axis_height_in, legend_font_size)
    legend_max_rows = int(max(1.0, _coerce_finite_float(style.get('legend_max_rows'), default_legend_max_rows)))
    legend_columns = 1 if trace_labels else _get_time_change_legend_columns(len(normalized_traces), legend_max_rows)
    legend_gap_in = 0.10 if normalized_traces else 0.0
    legend_width_in = _estimate_time_change_legend_width_in(
        [trace['label'] for trace in normalized_traces],
        legend_columns,
        legend_font_size,
    )
    fig_width_in = max(
        plot_area_width_in,
        left_in + axis_width_in + legend_gap_in + legend_width_in + 0.12,
    )
    fig, ax = plt.subplots(1, 1, figsize=(fig_width_in, panel_height_in))
    _apply_time_change_export_layout(fig, plot_area_width_in, panel_height_in)

    signal_kind = str(style.get('signal_kind', 'ms') or 'ms').lower()
    is_time_series = signal_kind in {'uv', 'tic', 'eic'}
    normalize = _coerce_bool(style.get('normalize', False), False)
    line_width = max(0.5, _coerce_finite_float(style.get('line_width', 0.8), 0.8))
    show_grid = _coerce_bool(style.get('show_grid', False), False)
    show_title = _coerce_bool(style.get('show_title', True), True)
    colors = ['#2ca02c', '#1f77b4', '#ff7f0e', '#d62728', '#9467bd',
              '#8c564b', '#e377c2', '#7f7f7f', '#bcbd22', '#17becf']

    default_x_offset = 0.10 if is_time_series else 20.0
    x_offset_step = _coerce_finite_float(style.get('x_offset_step'), default_x_offset)

    global_y_max = 0.0
    for trace in normalized_traces:
        if trace['y'].size > 0:
            global_y_max = max(global_y_max, float(np.nanmax(trace['y'])))
    default_y_offset = 10.0 if normalize else (global_y_max * 0.10 if global_y_max > 0 else 1.0)
    y_offset_step = _coerce_finite_float(style.get('y_offset_step'), default_y_offset)
    show_offset_guide = _coerce_bool(style.get('offset_guide', True), True)

    def _interp_trace_y(trace: dict, x_value: float) -> float:
        x_values = trace['x']
        y_values = trace['y']
        if x_values.size == 0 or y_values.size == 0:
            return 0.0
        if x_values.size == 1:
            return float(y_values[0])
        if x_value <= float(x_values[0]):
            return float(y_values[0])
        if x_value >= float(x_values[-1]):
            return float(y_values[-1])
        return float(np.interp(x_value, x_values, y_values))

    def _offset_guide_anchor_x() -> float:
        starts = [float(trace['x'][0]) for trace in normalized_traces if trace['x'].size > 0]
        default_anchor = 0.0 if is_time_series else (min(starts) if starts else 0.0)
        return _coerce_finite_float(style.get('offset_guide_anchor_x'), default_anchor)

    offset_guide_line = None

    def _plot_offset_traces(current_y_offset: float) -> dict[int, object]:
        nonlocal offset_guide_line
        ax.cla()
        offset_guide_line = None
        legend_handles = {}
        for index, trace in reversed(list(enumerate(normalized_traces))):
            x_values = trace['x'] + (index * x_offset_step)
            y_values = trace['y'].astype(float, copy=True)
            sd_values = None if trace['sd'] is None else trace['sd'].copy()
            if normalize:
                trace_max = float(np.nanmax(y_values)) if y_values.size > 0 else 0.0
                if trace_max > 0:
                    y_values = (y_values / trace_max) * 100.0
                    if sd_values is not None:
                        sd_values = (sd_values / trace_max) * 100.0
            y_values = y_values + (index * current_y_offset)
            color = colors[index % len(colors)]
            band = None
            if sd_values is not None:
                band = ax.fill_between(
                    x_values, y_values - sd_values, y_values + sd_values,
                    facecolor=color, alpha=0.18, edgecolor='none',
                    zorder=0.75,
                )
            (line,) = ax.plot(
                x_values,
                y_values,
                linewidth=line_width,
                color=color,
                label=trace['label'],
                zorder=len(normalized_traces) - index,
            )
            if band is not None:
                line._time_change_sd = sd_values
                line._time_change_sd_band = band
            legend_handles[index] = line
        if show_offset_guide and len(normalized_traces) > 1:
            anchor_x = _offset_guide_anchor_x()
            base_trace = normalized_traces[0]
            base_y = _interp_trace_y(base_trace, anchor_x)
            if normalize:
                base_trace_max = float(np.nanmax(base_trace['y'])) if base_trace['y'].size > 0 else 0.0
                if base_trace_max > 0:
                    base_y = (base_y / base_trace_max) * 100.0
            guide_x = []
            guide_y = []
            for index, _trace in enumerate(normalized_traces):
                guide_x.append(anchor_x + (index * x_offset_step))
                guide_y.append(base_y + (index * current_y_offset))
            (offset_guide_line,) = ax.plot(
                guide_x,
                guide_y,
                color='#8c8c8c',
                linewidth=0.8,
                linestyle='--',
                alpha=0.75,
                zorder=0.5,
            )
        return legend_handles

    target_angle = _coerce_finite_float(style.get('offset_angle_degrees'), np.nan)
    if normalized_traces and np.isfinite(target_angle) and 0.0 < target_angle < 90.0 and x_offset_step > 0:
        target_tan = float(np.tan(np.deg2rad(target_angle)))
        for _ in range(4):
            _plot_offset_traces(y_offset_step)
            fig.canvas.draw()
            xlim = ax.get_xlim()
            ylim = ax.get_ylim()
            x_span = float(xlim[1] - xlim[0])
            y_span = float(ylim[1] - ylim[0])
            axis_bounds = ax.get_position().bounds
            fig_width_in, fig_height_in = fig.get_size_inches()
            axis_width_in = float(axis_bounds[2] * fig_width_in)
            axis_height_in = float(axis_bounds[3] * fig_height_in)
            if x_span <= 0 or y_span <= 0 or axis_height_in <= 0:
                break
            next_y_offset = target_tan * x_offset_step * (y_span / x_span) * (axis_width_in / axis_height_in)
            if not np.isfinite(next_y_offset) or next_y_offset <= 0:
                break
            if abs(next_y_offset - y_offset_step) <= max(1e-9, abs(y_offset_step) * 1e-6):
                y_offset_step = next_y_offset
                break
            y_offset_step = next_y_offset

    legend_handles = _plot_offset_traces(y_offset_step)

    if not normalized_traces:
        ax.text(0.5, 0.5, "No time-change data", ha='center', va='center', transform=ax.transAxes)

    title = str(style.get('title') or 'Time Change')
    x_label = str(style.get('x_label') or ('Time (min)' if is_time_series else 'm/z'))
    wavelength_nm = _coerce_finite_float(style.get('uv_wavelength_nm'), np.nan)
    absorbance_label = f"Absorbance ({wavelength_nm:.0f} nm)" if np.isfinite(wavelength_nm) else "Absorbance"
    if signal_kind == 'uv':
        default_y_label = absorbance_label
    elif signal_kind == 'tic':
        default_y_label = 'Relative TIC Intensity + offset' if normalize else 'TIC Intensity + offset'
    elif signal_kind == 'eic':
        default_y_label = 'Relative EIC Intensity + offset' if normalize else 'EIC Intensity + offset'
    else:
        default_y_label = 'Relative Intensity + offset' if normalize else 'Intensity + offset'
    y_label = str(style.get('y_label') or default_y_label)

    ax.set_xlabel(x_label)
    ax.set_ylabel(y_label)
    if show_title:
        ax.set_title(title, fontweight='bold', y=1.03)
    if normalized_traces and not trace_labels:
        ordered_indexes = sorted(legend_handles)
        legend = ax.legend(
            [legend_handles[index] for index in ordered_indexes],
            [normalized_traces[index]['label'] for index in ordered_indexes],
            loc='upper left',
            bbox_to_anchor=(1.035, 1.0),
            fontsize=legend_font_size,
            frameon=False,
            ncol=legend_columns,
            handlelength=1.8,
            handletextpad=0.45,
            columnspacing=0.9,
            borderaxespad=0.0,
        )
        legend.set_in_layout(False)
        _fit_time_change_legend_in_canvas(
            fig,
            legend,
            plot_area_width_in,
            panel_height_in,
        )
    if show_grid:
        ax.grid(True, alpha=0.3)
    else:
        ax.grid(False)
    ax.spines['top'].set_visible(False)
    ax.spines['right'].set_visible(False)
    if not normalize:
        _apply_safe_scientific_y_format(ax, scilimits=(0, 0))

    _apply_time_change_export_layout(fig, plot_area_width_in, panel_height_in)
    if y_min is not None or y_max is not None:
        auto_min, auto_max = ax.get_ylim()
        bottom = auto_min if y_min is None else y_min
        top = auto_max if y_max is None else y_max
        if bottom >= top:
            span = max(auto_max - auto_min, abs(bottom if y_min is not None else top) * 0.05, 1.0)
            if y_max is None:
                top = bottom + span
            else:
                bottom = top - span
        ax.set_ylim(bottom, top)
    if trace_labels:
        _add_time_change_trace_labels(
            fig, legend_handles, plot_area_width_in, panel_height_in, legend_font_size,
            y_offset_step, offset_guide_line, y_min is None, y_max is None,
        )
    return fig


def create_deconvolution_figure(sample, start_time: float, end_time: float,
                                 deconv_results: list,
                                 style: dict = None) -> matplotlib.figure.Figure:
    """
    Create a comprehensive deconvolution figure with chromatogram, mass spectrum, and results.

    Args:
        sample: SampleData object
        start_time: Start of selected region
        end_time: End of selected region
        deconv_results: Deconvolution results
        style: Style settings dict

    Returns:
        Matplotlib Figure
    """
    from analysis import sum_spectra_in_range, get_theoretical_mz

    style = style or {}
    fig_width = max(1.0, _coerce_finite_float(style.get('fig_width', 8), 8.0))  # Smaller default
    line_width = max(0.1, _coerce_finite_float(style.get('line_width', 0.8), 0.8))
    show_grid = _coerce_bool(style.get('show_grid', True), True)
    deconv_x_min_da = _coerce_finite_float(style.get('deconv_x_min_da', 1000.0), 1000.0)
    deconv_x_max_da = _coerce_finite_float(style.get('deconv_x_max_da', 50000.0), 50000.0)
    deconv_show_obs_calc = _coerce_bool(style.get('deconv_show_obs_calc', False), False)
    deconv_calc_mass_da = style.get('deconv_calc_mass_da')
    sorted_results = _sort_deconvolution_components_by_intensity(deconv_results)

    fig = plt.figure(figsize=(fig_width, 5.5))  # Smaller, less zoomed in

    # Create grid: top row for chromatogram, bottom left for spectrum, bottom right for deconv
    gs = fig.add_gridspec(2, 2, height_ratios=[1, 2], hspace=0.45, wspace=0.3)

    # Top: TIC with selected region highlighted
    ax_tic = fig.add_subplot(gs[0, :])

    if sample.tic is not None and sample.ms_times is not None:
        ax_tic.plot(sample.ms_times, sample.tic, 'b-', linewidth=line_width)
        ax_tic.axvspan(start_time, end_time, alpha=0.3, color='yellow', label='Selected region')
        ax_tic.set_xlabel("Time (min)")
        ax_tic.set_ylabel("TIC Intensity")
        ax_tic.set_title(f"TIC - Selected region: {start_time:.2f} - {end_time:.2f} min", fontweight='bold')
        ax_tic.legend()
        if show_grid:
            ax_tic.grid(True, alpha=0.3)
        _apply_safe_scientific_y_format(ax_tic, scilimits=(0, 0))

    # Bottom left: Summed mass spectrum
    ax_spec = fig.add_subplot(gs[1, 0])

    from qtof_deconvolution import use_isotope_workflow, representative_scan
    isotope_aware=use_isotope_workflow(sample, style.get('intact_method', 'envelope'))
    if isotope_aware:
        points=representative_scan(sample,start_time,end_time);mz,intensity=points[:,0],points[:,1]
    else:
        mz, intensity = sum_spectra_in_range(sample, start_time, end_time)

    if len(mz) > 0:
        if isotope_aware: ax_spec.vlines(mz,0,intensity,color='b',linewidth=line_width)
        else: ax_spec.plot(mz, intensity, 'b-', linewidth=line_width)
        ax_spec.set_xlabel("m/z")
        ax_spec.set_ylabel("Intensity")
        ax_spec.set_title("Representative MS1 scan" if isotope_aware else "Summed Mass Spectrum", fontweight='bold', y=1.03)
        if show_grid:
            ax_spec.grid(True, alpha=0.3)
        _apply_safe_scientific_y_format(ax_spec, scilimits=(0, 0))

        # Add peak labels (only significant peaks > 20% of max)
        from analysis import find_spectrum_peaks
        peaks = [] if isotope_aware else find_spectrum_peaks(mz, intensity, height_threshold=0.2, min_distance=5, use_centroid=True)
        peak_mz_values = np.array([p['mz'] for p in peaks], dtype=float) if peaks else np.array([])
        label_mzs = []
        label_spacing = (ax_spec.get_xlim()[1]-ax_spec.get_xlim()[0]) * 7 / max(1, ax_spec.get_position().width * fig_width * 72)
        for peak in sorted(peaks, key=lambda p:p['intensity'], reverse=True):
            if getattr(sample, 'qtof_info', None) and any(abs(peak['mz']-old) < label_spacing for old in label_mzs):
                continue
            label_mzs.append(peak['mz'])
            ax_spec.annotate(
                f"{peak['mz']:.3f}" if getattr(sample, 'qtof_info', None) else f"{peak['mz']:.2f}",
                xy=(peak['mz'], peak['intensity']),
                xytext=(0, 3),
                textcoords='offset points',
                ha='center',
                fontsize=5,
                rotation=90
            )
        # Add headroom for labels
        y_max = intensity.max() if len(intensity) > 0 else 1
        ax_spec.set_ylim(0, y_max * 1.2)

        # Overlay theoretical charge-state guides for the top result.
        # Snap each guide to a nearby detected spectrum peak to avoid
        # visual mismatch between dashed guides and the blue trace.
        if sorted_results and len(sorted_results) > 0 and len(peak_mz_values) > 0:
            top_result = sorted_results[0]
            theoretical = get_theoretical_mz(top_result['mass'], top_result['charge_states'])
            snap_tolerance_da = 1.5
            used_peak_indices = set()
            for t in theoretical:
                nearest_idx = int(np.argmin(np.abs(peak_mz_values - t['mz'])))
                if nearest_idx in used_peak_indices:
                    continue
                nearest_mz = float(peak_mz_values[nearest_idx])
                if abs(nearest_mz - float(t['mz'])) <= snap_tolerance_da:
                    ax_spec.axvline(x=nearest_mz, color='red', linestyle='--', alpha=0.5, linewidth=0.5)
                    used_peak_indices.add(nearest_idx)

    # Bottom right: Deconvoluted masses (linear kDa scale with vertical lines)
    ax_deconv = fig.add_subplot(gs[1, 1])
    _plot_deconvoluted_masses_panel(
        ax_deconv,
        sorted_results,
        show_grid=show_grid,
        x_min_da=deconv_x_min_da,
        x_max_da=deconv_x_max_da,
        show_obs_calc=deconv_show_obs_calc,
        calc_mass_da=deconv_calc_mass_da,
    )

    plt.suptitle(f"Protein Deconvolution: {sample.name}", fontsize=10, fontweight='bold', y=0.97)

    return fig


def create_deconvoluted_masses_figure(
    sample_name: str,
    deconv_results: list,
    style: dict = None,
    spectrum: Optional[dict] = None,
) -> matplotlib.figure.Figure:
    """
    Create a standalone deconvoluted masses figure (single panel).

    Args:
        sample_name: Name of sample for title
        deconv_results: Deconvolution results (typically top-N already filtered)
        style: Style settings dict

    Returns:
        Matplotlib Figure
    """
    style = style or {}
    base_fig_width = max(1.0, _coerce_finite_float(style.get('fig_width', 8), 8.0))
    show_grid = _coerce_bool(style.get('show_grid', True), True)
    deconv_x_min_da = _coerce_finite_float(style.get('deconv_x_min_da', 1000.0), 1000.0)
    deconv_x_max_da = _coerce_finite_float(style.get('deconv_x_max_da', 50000.0), 50000.0)
    deconv_show_obs_calc = _coerce_bool(style.get('deconv_show_obs_calc', False), False)
    deconv_calc_mass_da = style.get('deconv_calc_mass_da')
    deconv_show_peak_labels = _coerce_bool(style.get('deconv_show_peak_labels', True), True)
    deconv_show_title = _coerce_bool(style.get('deconv_show_title', True), True)
    deconv_show_subtitle = _coerce_bool(style.get('deconv_show_subtitle', True), True)
    deconv_export_variant = str(style.get('deconv_export_variant', 'standard') or 'standard').lower()
    sample_subtitle = (sample_name[:-2] if sample_name.lower().endswith(".d") else sample_name) if deconv_show_subtitle else None
    sorted_results = _sort_deconvolution_components_by_intensity(deconv_results)

    # Match the physical panel size used by create_deconvolution_figure()
    # for the bottom-right deconvoluted-masses subplot.
    panel_width_in, panel_height_in = _get_deconvolution_panel_dimensions(base_fig_width)

    selected_component = _normalize_deconvolution_component(style.get('deconv_selected_component'))
    if selected_component is None and len(sorted_results) > 0:
        selected_component = _normalize_deconvolution_component(sorted_results[0])

    if deconv_export_variant == 'side-by-side':
        fig, axes = plt.subplots(
            1,
            2,
            figsize=(panel_width_in * 2.0, panel_height_in),
            gridspec_kw={'width_ratios': [1.0, 1.0], 'wspace': 0.36},
        )
        ax_mass, ax_inset = axes
        _plot_deconvoluted_masses_panel(
            ax_mass,
            sorted_results,
            show_grid=show_grid,
            x_min_da=deconv_x_min_da,
            x_max_da=deconv_x_max_da,
            subtitle=sample_subtitle,
            show_title=deconv_show_title,
            show_obs_calc=deconv_show_obs_calc,
            calc_mass_da=deconv_calc_mass_da,
            show_peak_labels=deconv_show_peak_labels,
        )
        _plot_deconvoluted_component_inset(ax_inset, selected_component, spectrum=spectrum)
        _apply_side_by_side_deconvolution_export_layout(fig)
        return fig

    fig_width_in = panel_width_in
    if deconv_export_variant == 'wide-inset':
        fig_width_in = panel_width_in * max(2.0, _coerce_finite_float(style.get('panel_width_multiplier', 2.0), 2.0))

    fig, ax = plt.subplots(1, 1, figsize=(fig_width_in, panel_height_in))
    if any(c.get('isotope_aware') for c in sorted_results):
        from matplotlib.ticker import MaxNLocator
        ax.ticklabel_format(axis='x',style='plain',useOffset=False)
        ax.xaxis.set_major_locator(MaxNLocator(nbins=3))
    _plot_deconvoluted_masses_panel(
        ax,
        sorted_results,
        show_grid=show_grid,
        x_min_da=deconv_x_min_da,
        x_max_da=deconv_x_max_da,
        subtitle=sample_subtitle,
        show_title=deconv_show_title,
        show_obs_calc=deconv_show_obs_calc,
        calc_mass_da=deconv_calc_mass_da,
        show_peak_labels=deconv_show_peak_labels,
    )
    _apply_locked_deconvolution_export_layout(fig)

    if deconv_export_variant == 'wide-inset' and selected_component is not None and selected_component.get('ion_mzs'):
        inset_ax = ax.inset_axes([0.70, 0.47, 0.27, 0.35])
        _plot_deconvoluted_component_inset(inset_ax, selected_component, spectrum=spectrum)

    return fig


def create_deconvolution_mass_spectrum_figure(
    sample_name: str,
    spectrum: Optional[dict],
    title: str = "Mass Spectrum",
    style: Optional[dict] = None,
    *,
    x_axis_width_multiplier: float = 1.0,
) -> matplotlib.figure.Figure:
    """Create a clean standalone deconvolution spectrum without ion guides."""
    style = style or {}
    base_fig_width = max(1.0, _coerce_finite_float(style.get('fig_width', 8), 8.0))
    line_width = max(0.5, _coerce_finite_float(style.get('line_width', 0.8), 0.8))
    show_grid = _coerce_bool(style.get('show_grid', True), True)
    show_title = _coerce_bool(style.get('deconv_show_title', True), True)
    show_subtitle = _coerce_bool(style.get('deconv_show_subtitle', True), True)
    sample_subtitle = (sample_name[:-2] if sample_name.lower().endswith('.d') else sample_name) if show_subtitle else None
    normalized_spectrum = _normalize_spectrum_payload(spectrum)

    panel_width_in, panel_height_in = _get_deconvolution_panel_dimensions(base_fig_width)
    fig, ax = plt.subplots(1, 1, figsize=(panel_width_in, panel_height_in))

    if normalized_spectrum is not None:
        if spectrum.get('representation') == 'calibrated centroid sticks':
            ax.vlines(normalized_spectrum['mz'],0,normalized_spectrum['intensities'],color='#1f77b4',linewidth=line_width)
        else:
            x, y = normalized_spectrum['mz'], normalized_spectrum['intensities']
            if spectrum.get('representation') == 'native measured QTOF profile':
                breaks = sorted({i+1 for i in spectrum.get('break_after', [])
                                 if isinstance(i, int) and 0 <= i < len(x)-1})
                x, y = np.insert(x, breaks, np.nan), np.insert(y, breaks, np.nan)
            ax.plot(x,y,color='#1f77b4',linewidth=line_width)
        ax.set_ylim(bottom=0)
    else:
        ax.text(0.5, 0.5, 'No mass spectrum available', ha='center', va='center', transform=ax.transAxes)

    ax.set_xlabel('m/z')
    ax.set_ylabel('Intensity')
    if show_title:
        title_y = 1.08 if sample_subtitle else 1.03
        ax.set_title(str(title or 'Mass Spectrum'), fontweight='bold', y=title_y)
    if sample_subtitle:
        sub_y = 1.02 if show_title else 1.03
        ax.text(
            0.5,
            sub_y,
            sample_subtitle,
            transform=ax.transAxes,
            ha='center',
            va='bottom',
            fontsize=7,
            fontweight='normal',
        )
    if show_grid:
        ax.grid(True, alpha=0.3)
    _apply_safe_scientific_y_format(ax, scilimits=(0, 0))
    ax.spines['top'].set_visible(False)
    ax.spines['right'].set_visible(False)
    _apply_locked_deconvolution_export_layout(fig, x_axis_width_multiplier=x_axis_width_multiplier)
    return fig


def _normalize_chromatogram_overlay_traces(
    traces: list[dict],
) -> list[tuple[str, np.ndarray, np.ndarray, str]]:
    normalized_traces: list[tuple[str, np.ndarray, np.ndarray, str]] = []
    fallback_colors = config.EIC_COLORS or ["#1f77b4"]
    for idx, trace in enumerate(traces or []):
        if not isinstance(trace, dict):
            continue
        raw_times = np.asarray(trace.get('times') or [], dtype=float)
        raw_intensities = np.asarray(trace.get('intensities') or [], dtype=float)
        count = min(raw_times.size, raw_intensities.size)
        if count <= 0:
            continue
        times = raw_times[:count]
        intensities = raw_intensities[:count]
        finite_mask = np.isfinite(times) & np.isfinite(intensities)
        if not np.any(finite_mask):
            continue
        label = str(trace.get('label') or f"Sample {idx + 1}")
        color = str(trace.get('color') or fallback_colors[idx % len(fallback_colors)])
        normalized_traces.append((label, times[finite_mask], intensities[finite_mask], color))
    return normalized_traces


def _render_chromatogram_overlay_axis(
    ax: plt.Axes,
    normalized_traces: list[tuple[str, np.ndarray, np.ndarray, str]],
    title: str,
    y_label: str,
    x_label: str,
    *,
    line_width: float = 0.8,
    show_grid: bool = False,
    x_range: Optional[tuple[float, float]] = None,
    title_y: float = 1.08,
    x_label_pad: float = 4.0,
    tick_pad: Optional[float] = None,
) -> None:
    if not normalized_traces:
        ax.text(0.5, 0.5, "No data available", ha='center', va='center', transform=ax.transAxes)
        ax.set_axis_off()
        return

    x_min = float('inf')
    x_max = float('-inf')
    for label, times, intensities, color in normalized_traces:
        ax.plot(times, intensities, color=color, label=label, linewidth=line_width)
        x_min = min(x_min, float(np.min(times)))
        x_max = max(x_max, float(np.max(times)))

    ax.set_title(title, fontweight='bold', y=title_y)
    ax.set_xlabel(x_label)
    ax.xaxis.labelpad = x_label_pad
    ax.set_ylabel(y_label)
    ax.legend(loc='upper right', fontsize='small', frameon=False)

    if (
        x_range is not None
        and len(x_range) == 2
        and np.isfinite(x_range[0])
        and np.isfinite(x_range[1])
        and float(x_range[1]) > float(x_range[0])
    ):
        ax.set_xlim(float(x_range[0]), float(x_range[1]))
    elif np.isfinite(x_min) and np.isfinite(x_max) and x_max > x_min:
        ax.set_xlim(x_min, x_max)

    if show_grid:
        ax.grid(True, alpha=0.3)

    _apply_safe_scientific_y_format(ax, scilimits=(-2, 3))
    # Match the deconvolution export framing: only left and bottom axes visible.
    ax.spines['top'].set_visible(False)
    ax.spines['right'].set_visible(False)
    if tick_pad is None:
        ax.tick_params(top=False, right=False)
    else:
        ax.tick_params(top=False, right=False, pad=tick_pad)


def create_chromatogram_overlay_export_figure(
    traces: list[dict],
    title: str,
    y_label: str = "Intensity",
    x_label: str = "Time (min)",
    style: Optional[dict] = None,
    x_range: Optional[tuple[float, float]] = None,
) -> matplotlib.figure.Figure:
    """Create a single-panel chromatogram overlay figure for progression exports."""
    style = style or {}
    base_fig_width = max(1.0, _coerce_finite_float(style.get('fig_width', 8.0), 8.0))
    line_width = max(0.1, _coerce_finite_float(style.get('line_width', 0.8), 0.8))
    show_grid = _coerce_bool(style.get('show_grid', False), False)
    panel_width_multiplier = max(1.0, _coerce_finite_float(style.get('panel_width_multiplier', 2.0), 2.0))
    panel_height_multiplier = max(0.5, _coerce_finite_float(style.get('panel_height_multiplier', 1.0), 1.0))

    panel_width_in, panel_height_in = _get_deconvolution_panel_dimensions(base_fig_width)
    # Match the existing standalone deconvolution export page geometry while
    # keeping progression 2x wider. This lets progression align visually with
    # the untouched deconvolution PDF without changing that export path.
    deconv_page_width_scale = 0.985516693
    deconv_page_height_scale = 1.00101474
    fig_width_in = panel_width_in * panel_width_multiplier * deconv_page_width_scale
    fig_height_in = panel_height_in * panel_height_multiplier * deconv_page_height_scale
    fig, ax = plt.subplots(1, 1, figsize=(fig_width_in, fig_height_in))

    normalized_traces = _normalize_chromatogram_overlay_traces(traces)
    _render_chromatogram_overlay_axis(
        ax,
        normalized_traces,
        title,
        y_label,
        x_label,
        line_width=line_width,
        show_grid=show_grid,
        x_range=x_range,
    )

    if not normalized_traces:
        plt.tight_layout(pad=0.8)
        return fig

    # Keep a fixed panel box so editable PDF exports retain the same maximum
    # y-axis spine height as the deconvolution PDF, regardless of tick labels.
    fig.subplots_adjust(
        left=0.1250644595709571,
        right=0.9645386413641364,
        bottom=0.18161080125814368,
        top=0.8367908466096177,
    )
    return fig


def create_stacked_chromatogram_overlay_export_figure(
    panels: list[dict],
) -> matplotlib.figure.Figure:
    """Create one tall stacked chromatogram export page for combined progression PDFs."""
    normalized_panels = [panel for panel in (panels or []) if isinstance(panel, dict)]
    if not normalized_panels:
        fig, ax = plt.subplots(1, 1, figsize=(8.0, 4.0))
        ax.text(0.5, 0.5, "No data available", ha='center', va='center', transform=ax.transAxes)
        ax.set_axis_off()
        plt.tight_layout(pad=0.8)
        return fig

    default_style = normalized_panels[0].get("style", {})
    if not isinstance(default_style, dict):
        default_style = {}

    base_fig_width = max(1.0, _coerce_finite_float(default_style.get('fig_width', 8.0), 8.0))
    panel_width_multiplier = max(1.0, _coerce_finite_float(default_style.get('panel_width_multiplier', 2.0), 2.0))
    panel_height_multiplier = max(0.5, _coerce_finite_float(default_style.get('panel_height_multiplier', 1.0), 1.0))

    panel_width_in, panel_height_in = _get_deconvolution_panel_dimensions(base_fig_width)
    deconv_page_width_scale = 0.985516693
    deconv_page_height_scale = 1.00101474
    fig_width_in = panel_width_in * panel_width_multiplier * deconv_page_width_scale
    single_panel_height_in = panel_height_in * panel_height_multiplier * deconv_page_height_scale

    left = 0.1250644595709571
    right = 0.9645386413641364
    single_bottom = 0.18161080125814368
    single_top = 0.8367908466096177
    bottom_margin_in = single_panel_height_in * single_bottom
    top_margin_in = single_panel_height_in * (1.0 - single_top)
    axis_height_in = max(0.1, single_panel_height_in * (single_top - single_bottom))
    stacked_top_margin_in = max(0.20, min(top_margin_in, axis_height_in * 0.11))
    stacked_bottom_margin_in = max(0.24, min(bottom_margin_in, axis_height_in * 0.14))
    stacked_panel_height_in = axis_height_in + stacked_top_margin_in + stacked_bottom_margin_in
    total_height_in = stacked_panel_height_in * len(normalized_panels)

    fig = plt.figure(figsize=(fig_width_in, total_height_in))

    for index, panel in enumerate(normalized_panels):
        slot_bottom_in = (len(normalized_panels) - index - 1) * stacked_panel_height_in
        ax_bottom = (slot_bottom_in + stacked_bottom_margin_in) / total_height_in
        ax_height = axis_height_in / total_height_in
        ax = fig.add_axes([left, ax_bottom, right - left, ax_height])

        style = panel.get("style", {})
        if not isinstance(style, dict):
            style = {}
        line_width = max(0.1, _coerce_finite_float(style.get('line_width', 0.8), 0.8))
        show_grid = _coerce_bool(style.get('show_grid', False), False)

        x_range_raw = panel.get("x_range")
        x_range = None
        if isinstance(x_range_raw, (list, tuple)) and len(x_range_raw) == 2:
            x0 = _coerce_finite_float(x_range_raw[0], np.nan)
            x1 = _coerce_finite_float(x_range_raw[1], np.nan)
            if np.isfinite(x0) and np.isfinite(x1) and x1 > x0:
                x_range = (float(x0), float(x1))

        normalized_traces = _normalize_chromatogram_overlay_traces(panel.get("traces", []))
        _render_chromatogram_overlay_axis(
            ax,
            normalized_traces,
            str(panel.get("title", "Time Progression")),
            str(panel.get("y_label", "Intensity")),
            str(panel.get("x_label", "Time (min)")),
            line_width=line_width,
            show_grid=show_grid,
            x_range=x_range,
            title_y=1.0,
            x_label_pad=-0.5,
            tick_pad=0.5,
        )
    return fig


def _fit_linear_points(points: list[dict]) -> Optional[dict]:
    usable: list[tuple[float, float]] = []
    for point in points or []:
        if not isinstance(point, dict):
            continue
        x_val = _coerce_finite_float(point.get('x'), np.nan)
        y_val = _coerce_finite_float(point.get('y'), np.nan)
        if np.isfinite(x_val) and np.isfinite(y_val):
            usable.append((x_val, y_val))

    if len(usable) < 2:
        return None

    x_arr = np.asarray([item[0] for item in usable], dtype=float)
    y_arr = np.asarray([item[1] for item in usable], dtype=float)
    if np.unique(x_arr).size < 2:
        return None

    slope, intercept = np.polyfit(x_arr, y_arr, 1)
    y_fit = slope * x_arr + intercept
    ss_res = float(np.sum((y_arr - y_fit) ** 2))
    ss_tot = float(np.sum((y_arr - np.mean(y_arr)) ** 2))
    r_squared = 1.0 if ss_tot <= 0 else 1.0 - (ss_res / ss_tot)
    return {
        'slope': float(slope),
        'intercept': float(intercept),
        'r_squared': float(r_squared),
    }


def create_calibration_curve_export_figure(
    points: list[dict],
    title: str,
    x_label: str = "Concentration (μM)",
    y_label: str = "Integrated Area",
    style: Optional[dict] = None,
    fit: Optional[dict] = None,
) -> matplotlib.figure.Figure:
    """Create a single-panel calibration-curve export figure."""
    style = style or {}
    base_fig_width = max(1.0, _coerce_finite_float(style.get('fig_width', 6.0), 6.0))
    panel_width_in, panel_height_in = _get_deconvolution_panel_dimensions(base_fig_width)
    fig, ax = plt.subplots(1, 1, figsize=(panel_width_in, panel_height_in))
    fig.patch.set_facecolor('none')
    fig.patch.set_alpha(0.0)
    ax.set_facecolor('none')

    normalized_points: list[dict] = []
    for idx, point in enumerate(points or []):
        if not isinstance(point, dict):
            continue
        x_val = _coerce_finite_float(point.get('x'), np.nan)
        y_val = _coerce_finite_float(point.get('y'), np.nan)
        y_sd = _coerce_finite_float(point.get('y_sd'), 0.0)
        if not np.isfinite(x_val) or not np.isfinite(y_val):
            continue
        normalized_points.append({
            'x': x_val,
            'y': y_val,
            'y_sd': max(0.0, y_sd) if np.isfinite(y_sd) else 0.0,
            'label': str(point.get('label') or f"Point {idx + 1}"),
        })

    if not normalized_points:
        ax.text(0.5, 0.5, "No calibration points", ha='center', va='center', transform=ax.transAxes)
        ax.set_axis_off()
        plt.tight_layout(pad=0.8)
        return fig

    x_vals = np.asarray([point['x'] for point in normalized_points], dtype=float)
    y_vals = np.asarray([point['y'] for point in normalized_points], dtype=float)
    fit_result = fit if isinstance(fit, dict) else _fit_linear_points(normalized_points)
    slope = _coerce_finite_float(fit_result.get('slope') if fit_result else np.nan, np.nan)
    intercept = _coerce_finite_float(fit_result.get('intercept') if fit_result else np.nan, np.nan)
    r_squared = _coerce_finite_float(fit_result.get('r_squared') if fit_result else np.nan, np.nan)

    x_span = float(np.max(x_vals) - np.min(x_vals)) if x_vals.size > 1 else 0.0
    x_margin = max(2.0, x_span * 0.05)
    x_min = min(0.0, float(np.min(x_vals)) - x_margin)
    x_max = float(np.max(x_vals)) + x_margin
    y_err = np.asarray([point.get('y_sd', 0.0) for point in normalized_points], dtype=float)
    y_max = float(np.max(y_vals + y_err)) if y_vals.size > 0 else 1.0
    y_max = max(y_max * 1.08, 1.0)

    if np.isfinite(slope) and np.isfinite(intercept):
        fit_x = np.linspace(float(np.min(x_vals)), float(np.max(x_vals)), 300)
        fit_y = slope * fit_x + intercept
        ax.plot(
            fit_x,
            fit_y,
            color=str(style.get('line_color') or "#1f77b4"),
            linewidth=max(0.1, _coerce_finite_float(style.get('line_width', 2.0), 2.0)),
            zorder=2,
        )

    ax.scatter(
        x_vals,
        y_vals,
        s=max(1.0, _coerce_finite_float(style.get('point_size', 26.0), 26.0)),
        facecolor=str(style.get('point_face_color') or "#1f77b4"),
        edgecolor=str(style.get('point_edge_color') or "#0d4f8a"),
        linewidth=max(0.1, _coerce_finite_float(style.get('point_edge_width', 0.8), 0.8)),
        clip_on=False,
        zorder=3,
    )
    if np.any(y_err > 0):
        ax.errorbar(
            x_vals,
            y_vals,
            yerr=y_err,
            fmt='none',
            ecolor=str(style.get('point_edge_color') or "#0d4f8a"),
            elinewidth=max(0.1, _coerce_finite_float(style.get('point_edge_width', 0.8), 0.8)),
            capsize=3,
            capthick=max(0.1, _coerce_finite_float(style.get('point_edge_width', 0.8), 0.8)),
            zorder=2.5,
        )

    ax.set_title(title, fontweight='bold', y=1.03)
    ax.set_xlabel(x_label)
    ax.set_ylabel(y_label)
    ax.set_xlim(x_min, x_max)
    ax.set_ylim(0, y_max)
    ax.grid(False)
    ax.spines['top'].set_visible(False)
    ax.spines['right'].set_visible(False)
    ax.tick_params(top=False, right=False)
    _apply_safe_scientific_y_format(ax, scilimits=(-2, 3))

    if np.isfinite(slope) and np.isfinite(intercept) and np.isfinite(r_squared):
        fit_text = f"y = {slope:.1f}x {intercept:+.1f}\nR$^2$ = {r_squared:.4f}"
        ax.text(
            0.04,
            0.96,
            fit_text,
            transform=ax.transAxes,
            ha='left',
            va='top',
            fontsize=8,
            fontweight='bold',
        )

    fig.subplots_adjust(left=0.25, right=0.98, bottom=0.22, top=0.86)
    return fig


def create_uptake_assay_export_figure(
    points: list[dict],
    title: str,
    x_label: str = "Concentration (μM)",
    y_label: str = "Integrated Area",
    style: Optional[dict] = None,
    fit: Optional[dict] = None,
    assay_points: Optional[list[dict]] = None,
    assay_title: str = "Uptake Assay",
    assay_y_label: str = "Calculated Concentration (μM)",
) -> matplotlib.figure.Figure:
    """Create a calibration export, with an optional uptake bar chart beside it."""
    normalized_assay_points: list[dict] = []
    for idx, point in enumerate(assay_points or []):
        if not isinstance(point, dict):
            continue
        label = str(point.get('label') or f"Sample {idx + 1}").strip()
        y_val = _coerce_finite_float(point.get('y'), np.nan)
        y_sd = _coerce_finite_float(point.get('y_sd'), 0.0)
        if not label or not np.isfinite(y_val):
            continue
        normalized_assay_points.append({
            'label': label,
            'y': y_val,
            'y_sd': max(0.0, y_sd) if np.isfinite(y_sd) else 0.0,
        })

    if not normalized_assay_points:
        return create_calibration_curve_export_figure(
            points=points,
            title=title,
            x_label=x_label,
            y_label=y_label,
            style=style,
            fit=fit,
        )

    style = style or {}
    base_fig_width = max(1.0, _coerce_finite_float(style.get('fig_width', 6.0), 6.0))
    panel_width_in, panel_height_in = _get_deconvolution_panel_dimensions(base_fig_width)
    label_count = len(normalized_assay_points)
    longest_label = max((len(point['label']) for point in normalized_assay_points), default=0)
    bar_width_in = panel_width_in + max(0.0, (label_count - 4) * 0.255) + max(0.0, (longest_label - 14) * 0.05)
    curve_width_in = panel_width_in
    needs_rotation = label_count >= 4 or longest_label > 14
    extra_label_height_in = 0.25 if not needs_rotation else min(1.45, 0.78 + max(0, longest_label - 14) * 0.065)
    top_margin = 0.84
    bottom_margin = max(0.22, min(0.52, (extra_label_height_in / max(panel_height_in + extra_label_height_in, 0.1)) + 0.08))
    calibration_axis_height_in = panel_height_in * (0.86 - 0.22)
    available_axis_frac = max(0.12, top_margin - bottom_margin)
    figure_height_in = calibration_axis_height_in / available_axis_frac
    fig, axes = plt.subplots(
        1,
        2,
        figsize=(curve_width_in + bar_width_in + 0.55, figure_height_in),
        squeeze=False,
        gridspec_kw={'width_ratios': [curve_width_in, bar_width_in]},
    )
    ax_curve = axes[0, 0]
    ax_bar = axes[0, 1]
    fig.patch.set_facecolor('none')
    fig.patch.set_alpha(0.0)
    ax_curve.set_facecolor('none')
    ax_bar.set_facecolor('none')

    normalized_points: list[dict] = []
    for idx, point in enumerate(points or []):
        if not isinstance(point, dict):
            continue
        x_val = _coerce_finite_float(point.get('x'), np.nan)
        y_val = _coerce_finite_float(point.get('y'), np.nan)
        y_sd = _coerce_finite_float(point.get('y_sd'), 0.0)
        if not np.isfinite(x_val) or not np.isfinite(y_val):
            continue
        normalized_points.append({
            'x': x_val,
            'y': y_val,
            'y_sd': max(0.0, y_sd) if np.isfinite(y_sd) else 0.0,
            'label': str(point.get('label') or f"Point {idx + 1}"),
        })

    if not normalized_points:
        ax_curve.text(0.5, 0.5, "No calibration points", ha='center', va='center', transform=ax_curve.transAxes)
        ax_curve.set_axis_off()
    else:
        x_vals = np.asarray([point['x'] for point in normalized_points], dtype=float)
        y_vals = np.asarray([point['y'] for point in normalized_points], dtype=float)
        fit_result = fit if isinstance(fit, dict) else _fit_linear_points(normalized_points)
        slope = _coerce_finite_float(fit_result.get('slope') if fit_result else np.nan, np.nan)
        intercept = _coerce_finite_float(fit_result.get('intercept') if fit_result else np.nan, np.nan)
        r_squared = _coerce_finite_float(fit_result.get('r_squared') if fit_result else np.nan, np.nan)

        x_span = float(np.max(x_vals) - np.min(x_vals)) if x_vals.size > 1 else 0.0
        x_margin = max(2.0, x_span * 0.05)
        x_min = min(0.0, float(np.min(x_vals)) - x_margin)
        x_max = float(np.max(x_vals)) + x_margin
        y_err = np.asarray([point.get('y_sd', 0.0) for point in normalized_points], dtype=float)
        y_max = float(np.max(y_vals + y_err)) if y_vals.size > 0 else 1.0
        y_max = max(y_max * 1.08, 1.0)

        if np.isfinite(slope) and np.isfinite(intercept):
            fit_x = np.linspace(float(np.min(x_vals)), float(np.max(x_vals)), 300)
            fit_y = slope * fit_x + intercept
            ax_curve.plot(
                fit_x,
                fit_y,
                color=str(style.get('line_color') or "#1f77b4"),
                linewidth=max(0.1, _coerce_finite_float(style.get('line_width', 2.0), 2.0)),
                zorder=2,
            )

        ax_curve.scatter(
            x_vals,
            y_vals,
            s=max(1.0, _coerce_finite_float(style.get('point_size', 26.0), 26.0)),
            facecolor=str(style.get('point_face_color') or "#1f77b4"),
            edgecolor=str(style.get('point_edge_color') or "#0d4f8a"),
            linewidth=max(0.1, _coerce_finite_float(style.get('point_edge_width', 0.8), 0.8)),
            clip_on=False,
            zorder=3,
        )
        if np.any(y_err > 0):
            ax_curve.errorbar(
                x_vals,
                y_vals,
                yerr=y_err,
                fmt='none',
                ecolor=str(style.get('point_edge_color') or "#0d4f8a"),
                elinewidth=max(0.1, _coerce_finite_float(style.get('point_edge_width', 0.8), 0.8)),
                capsize=3,
                capthick=max(0.1, _coerce_finite_float(style.get('point_edge_width', 0.8), 0.8)),
                zorder=2.5,
            )

        ax_curve.set_title(title, fontweight='bold', y=1.03)
        ax_curve.set_xlabel(x_label)
        ax_curve.set_ylabel(y_label)
        ax_curve.set_xlim(x_min, x_max)
        ax_curve.set_ylim(0, y_max)
        ax_curve.grid(False)
        ax_curve.spines['top'].set_visible(False)
        ax_curve.spines['right'].set_visible(False)
        ax_curve.tick_params(top=False, right=False)
        _apply_safe_scientific_y_format(ax_curve, scilimits=(-2, 3))

        if np.isfinite(slope) and np.isfinite(intercept) and np.isfinite(r_squared):
            fit_text = f"y = {slope:.1f}x {intercept:+.1f}\nR$^2$ = {r_squared:.4f}"
            ax_curve.text(
                0.04,
                0.96,
                fit_text,
                transform=ax_curve.transAxes,
                ha='left',
                va='top',
                fontsize=8,
                fontweight='bold',
            )

    labels = [point['label'] for point in normalized_assay_points]
    y_vals = np.asarray([point['y'] for point in normalized_assay_points], dtype=float)
    y_err = np.asarray([point['y_sd'] for point in normalized_assay_points], dtype=float)
    bar_width = 0.09
    inter_bar_gap = 0.0135
    spacing = bar_width + inter_bar_gap
    x_pos = np.arange(len(labels), dtype=float) * spacing
    bar_color = str(style.get('point_face_color') or "#1f77b4")
    edge_color = str(style.get('point_edge_color') or "#0d4f8a")
    line_width = max(0.1, _coerce_finite_float(style.get('point_edge_width', 0.8), 0.8))
    ax_bar.bar(
        x_pos,
        y_vals,
        width=bar_width,
        color=bar_color,
        edgecolor=edge_color,
        linewidth=line_width,
        zorder=3,
    )
    if np.any(y_err > 0):
        ax_bar.errorbar(
            x_pos,
            y_vals,
            yerr=y_err,
            fmt='none',
            ecolor=edge_color,
            elinewidth=line_width,
            capsize=3,
            capthick=line_width,
            zorder=4,
        )

    y_low = float(np.min(y_vals - y_err)) if y_vals.size > 0 else 0.0
    y_high = float(np.max(y_vals + y_err)) if y_vals.size > 0 else 1.0
    if y_low >= 0:
        y_low = 0.0
    else:
        y_low *= 1.08
    y_high = max(y_high * 1.08, 1.0)

    ax_bar.set_title(assay_title, fontweight='bold', y=1.03)
    ax_bar.set_xlabel("Sample Name")
    ax_bar.set_ylabel(assay_y_label)
    ax_bar.set_xticks(x_pos)
    rotation = 45 if needs_rotation else 0
    tick_font_size = 6 if longest_label > 26 else 7 if longest_label > 20 else 8 if longest_label > 14 else 9
    ax_bar.set_xticklabels(
        labels,
        fontsize=tick_font_size,
        rotation=rotation,
        ha='right' if rotation else 'center',
        rotation_mode='anchor',
    )
    ax_bar.set_xlim(
        -(bar_width / 2.0) - inter_bar_gap,
        (x_pos[-1] if len(x_pos) else 0.0) + (bar_width / 2.0) + inter_bar_gap,
    )
    ax_bar.set_ylim(y_low, y_high)
    ax_bar.grid(False)
    ax_bar.spines['top'].set_visible(False)
    ax_bar.spines['right'].set_visible(False)
    ax_bar.tick_params(top=False, right=False)
    _apply_safe_scientific_y_format(ax_bar, scilimits=(-2, 3))

    fig.subplots_adjust(left=0.10, right=0.98, bottom=bottom_margin, top=top_margin, wspace=0.34)
    return fig


def create_ion_selection_figure(
    mz: np.ndarray,
    intensity: np.ndarray,
    deconv_results: list,
    style: dict = None,
    panel_slots: Optional[int] = None,
    reference_intensity: Optional[float] = None,
) -> matplotlib.figure.Figure:
    """Create a figure showing the m/z spectrum with colored markers for each
    deconvoluted component's selected ions (Agilent-style peak assignment).

    Args:
        mz: Raw m/z array of the summed spectrum.
        intensity: Raw intensity array of the summed spectrum.
        deconv_results: Deconvolution results containing ``ion_mzs``,
            ``ion_charges``, and ``ion_intensities`` per component.
        style: Style settings dict.

    Returns:
        Matplotlib Figure.
    """
    style = style or {}
    fig_width = style.get('fig_width', 12)
    line_width = style.get('line_width', 0.8)
    show_grid = style.get('show_grid', True)
    sorted_results = _sort_deconvolution_components_by_intensity(deconv_results)

    colors = ['#2ca02c', '#1f77b4', '#ff7f0e', '#d62728', '#9467bd',
              '#8c564b', '#e377c2', '#7f7f7f', '#bcbd22', '#17becf']

    n_results = len(sorted_results)
    if n_results == 0:
        fig, ax = plt.subplots(1, 1, figsize=(fig_width, 3))
        ax.text(0.5, 0.5, 'No results', ha='center', va='center', transform=ax.transAxes)
        return fig

    n_axes = max(n_results, int(panel_slots or n_results))
    fig, axes = plt.subplots(n_axes, 1, figsize=(fig_width, 2.2 * n_axes),
                             sharex=True, squeeze=False)

    max_int = float(np.max(intensity)) if len(intensity) > 0 else 1.0
    rel_reference_intensity = _coerce_finite_float(reference_intensity, np.nan)
    if not np.isfinite(rel_reference_intensity) or rel_reference_intensity <= 0:
        rel_reference_intensity = _coerce_finite_float(sorted_results[0].get('intensity'), 1.0)
    if rel_reference_intensity <= 0:
        rel_reference_intensity = 1.0

    for idx, r in enumerate(sorted_results):
        ax = axes[idx, 0]
        color = colors[idx % len(colors)]

        # Draw full spectrum in light gray
        if r.get('isotope_aware'):
            ax.vlines(mz,0,intensity,color='#cccccc',linewidth=.5,zorder=1)
            for envelope in r.get('envelopes',[]):
                points=np.asarray(envelope['envelope'],dtype=float)
                ax.vlines(points[:,0],0,points[:,1],color=color,linewidth=.8,zorder=2)
        else:
            ax.plot(mz, intensity, color='#cccccc', linewidth=0.5, zorder=1)

        # Highlight selected ion peaks
        ion_mzs = r.get('ion_mzs', [])
        ion_charges = r.get('ion_charges', [])
        ion_ints = r.get('ion_intensities', [])

        if ion_mzs:
            for ion_index, (mz_val, z, ion_int) in enumerate(zip(ion_mzs, ion_charges, ion_ints)):
                # Envelope fits can land between measured peaks. The API
                # supplies a bounded local display peak without changing the fit.
                display_peaks = r.get('ion_display_peaks') or []
                marker = display_peaks[ion_index] if ion_index < len(display_peaks) else None
                if not r.get('isotope_aware') and isinstance(marker, dict):
                    peak_mz = _coerce_finite_float(marker.get('mz'), np.nan)
                    if np.isfinite(peak_mz):
                        mz_val = peak_mz
                # Read the plotted spectrum, including any blank subtraction.
                raw_int = max((point[1] for envelope in r.get('envelopes',[]) for point in envelope['envelope'] if point[0]==mz_val),default=0.) if r.get('isotope_aware') else float(np.interp(mz_val, mz, intensity))
                ax.vlines(mz_val, 0, raw_int, color=color, linewidth=1.5, zorder=3)
                # Label with charge state
                ax.annotate(
                    f"z={z}",
                    xy=(mz_val, raw_int),
                    xytext=(0, 3),
                    textcoords='offset points',
                    ha='center', fontsize=6,
                    color=color, fontweight='bold',
                    zorder=4,
                )

        # Title with mass and charge range
        mass_val = r['mass']
        mass_str = _component_mass_label(r)
        charges = r.get('charge_states', [])
        rel_pct = r['intensity'] / rel_reference_intensity * 100 if rel_reference_intensity > 0 else 0
        charge_str = f"z={min(charges)}-{max(charges)}" if len(charges) > 1 else f"z={charges[0]}" if charges else ""
        ax.set_title(f"{mass_str} Da  ({charge_str}, {rel_pct:.0f}%)", fontsize=8,
                     fontweight='bold', color=color, loc='left')

        ax.set_ylabel("Intensity", fontsize=7)
        ax.set_ylim(0, max_int * 1.15)
        _apply_safe_scientific_y_format(ax, scilimits=(0, 0))
        if show_grid:
            ax.grid(True, alpha=0.2)

    for idx in range(n_results, n_axes):
        axes[idx, 0].set_axis_off()

    axes[n_results - 1, 0].set_xlabel("m/z")
    fig.suptitle("Ion Selection per Component", fontsize=10, fontweight='bold')
    plt.tight_layout(rect=[0, 0, 1, 0.97])
    return fig


def create_report_info_page(
    sample_name: str,
    acq_method: Optional[str],
    app_version: str,
    time_range: Optional[tuple[float, float]],
    parameters: dict,
    results: Optional[list[dict]],
    acq_info: Optional[dict] = None,
) -> matplotlib.figure.Figure:
    """Render sample info + results table as a monospace-text report page (Agilent style).

    Args:
        sample_name: Name of the sample
        acq_method: Acquisition method string
        app_version: Application version
        time_range: (start, end) deconvolution time window, or None
        parameters: Dict of deconvolution parameters to display
        results: Deconvolution results list, or None
        acq_info: Optional dict of all acquisition metadata from acq.txt

    Returns:
        Matplotlib Figure (A4 portrait)
    """
    A4_W, A4_H = 8.27, 11.69  # inches
    fig = plt.figure(figsize=(A4_W, A4_H))
    fig.patch.set_facecolor('white')

    mono = {'family': 'monospace', 'fontsize': 9}
    sep_line = "=" * 70

    # Build text lines top-down
    lines: list[str] = []
    lines.append("Spectrum Deconvolution")
    lines.append(f"Sample Name: {sample_name}")
    if acq_method:
        lines.append(f"Method:      {acq_method}")
    lines.append("")
    lines.append(sep_line)

    # Acquisition info (two-column where possible)
    acq = acq_info or {}
    left_items = []
    right_items = []
    _map_left = [
        ('Acq. Operator', 'Acq. Operator'),
        ('Operator', 'Acq. Operator'),
        ('Acq. Instrument', 'Acq. Instrument'),
        ('Instrument', 'Acq. Instrument'),
        ('Injection Date', 'Injection Date'),
    ]
    _map_right = [
        ('Seq. Line', 'Seq. Line'),
        ('Location', 'Location'),
        ('Inj', 'Inj'),
        ('Inj Volume', 'Inj Volume'),
    ]
    seen = set()
    for acq_key, label in _map_left:
        if acq_key in acq and label not in seen:
            left_items.append(f"{label:18s}: {acq[acq_key]}")
            seen.add(label)
    for acq_key, label in _map_right:
        if acq_key in acq and label not in seen:
            right_items.append(f"{label:12s}: {acq[acq_key]}")
            seen.add(label)

    max_rows = max(len(left_items), len(right_items))
    for i in range(max_rows):
        left = left_items[i] if i < len(left_items) else ""
        right = right_items[i] if i < len(right_items) else ""
        lines.append(f"{left:45s}{right}")

    # Method info
    if 'Method' in acq and acq['Method'] != acq_method:
        lines.append(f"{'Method':18s}: {acq['Method']}")
    if 'Method Info' in acq:
        lines.append(f"{'Method Info':18s}: {acq['Method Info']}")

    lines.append("")
    lines.append(sep_line)

    # Deconvolution time range
    if time_range:
        lines.append(
            f"Deconvolution window: {time_range[0]:.3f} - {time_range[1]:.3f} min"
        )
        lines.append("")

    # Deconvolution Parameters section
    lines.append(f"{'Deconvolution Parameters':^70s}")
    lines.append(sep_line)
    lines.append("")
    if parameters:
        for key, val in parameters.items():
            lines.append(f"{key + ':':24s}{val}")
    else:
        lines.append("(default parameters)")
    lines.append("")

    # Results table
    if results:
        lines.append(sep_line)
        lines.append(f"{'Detected Masses':^70s}")
        lines.append(sep_line)
        lines.append("")
        hdr = f"{'Component':>10s}  {'Molecular':>12s}  {'Absolute':>12s}  {'Relative':>10s}"
        hdr2 = f"{'':>10s}  {'Weight':>12s}  {'Abundance':>12s}  {'Abundance':>10s}"
        lines.append(hdr)
        lines.append(hdr2)
        top_int = results[0]['intensity']
        for i, r in enumerate(results):
            label = chr(ord('A') + i) if i < 26 else str(i + 1)
            rel = r['intensity'] / top_int * 100
            lines.append(
                f"{label:>10s}  {r['mass']:>12.2f}  {r['intensity']:>12.0f}  {rel:>10.2f}"
            )
        lines.append("")
    elif results is not None:
        lines.append("")
        lines.append("No masses detected.")

    # Render all lines
    x0, y0 = 0.06, 0.95
    line_spacing = 0.017
    for i, line in enumerate(lines):
        y_pos = y0 - i * line_spacing
        if y_pos < 0.04:
            break
        fig.text(x0, y_pos, line, **mono, va='top')

    return fig


def add_report_footer(
    fig: matplotlib.figure.Figure,
    app_version: str,
    page_number: int,
    total_pages: Optional[int] = None,
    generated_at: Optional[str] = None,
    app_name: str = "CATrupole",
) -> None:
    """Apply a consistent report footer across all generated PDF pages."""
    version_label = str(app_version or "").strip() or "dev"
    if not version_label.lower().startswith("v"):
        version_label = f"v{version_label}"

    timestamp = str(generated_at or "").strip()
    if not timestamp:
        timestamp = datetime.now().strftime("%Y-%m-%d %H:%M")

    page_label = f"Page {int(page_number)}"
    if total_pages is not None and int(total_pages) > 0:
        page_label = f"{page_label} / {int(total_pages)}"

    fig.text(
        0.06,
        0.02,
        f"{app_name} {version_label}  {timestamp}",
        fontsize=8,
        family='monospace',
        color='#666666',
    )
    fig.text(
        0.94,
        0.02,
        page_label,
        fontsize=8,
        family='monospace',
        color='#666666',
        ha='right',
    )
