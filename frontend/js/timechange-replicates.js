/** Derive explicitly assigned replicate summaries without changing acquired data. */
const timeChangeReplicates = (() => {
  const isTimeSeries = (kind) => ['uv', 'tic', 'eic'].includes(kind);
  const finite = (value) => typeof value === 'number' && Number.isFinite(value);

  function coordinates(spectrum, kind) {
    return isTimeSeries(kind) ? spectrum?.times : spectrum?.mz;
  }

  function validPairs(spectrum, kind) {
    if (!spectrum || spectrum.status === 'error') return null;
    const x = coordinates(spectrum, kind);
    const y = spectrum.intensities;
    if (!Array.isArray(x) || !Array.isArray(y)) return null;
    const pairs = [];
    for (let index = 0; index < Math.min(x.length, y.length); index += 1) {
      if (finite(x[index]) && finite(y[index])) pairs.push([x[index], y[index]]);
    }
    return pairs.length ? pairs : null;
  }

  function maximum(values) {
    // Match Time Change's existing normalization: entirely negative signals
    // have no positive maximum and remain on their original scale.
    let result = 0;
    for (const value of values) if (finite(value) && value > result) result = value;
    return result;
  }

  function independentTrace(spectrum, kind, index) {
    const pairs = validPairs(spectrum, kind);
    if (!pairs) return null;
    const x = pairs.map((pair) => pair[0]);
    const intensities = pairs.map((pair) => pair[1]);
    return {
      label: spectrum.name || spectrum.path || `Sample ${index + 1}`,
      x,
      mz: x,
      intensities,
      maxIntensity: maximum(intensities),
    };
  }

  function prepareMember(spectrum, kind) {
    const pairs = validPairs(spectrum, kind);
    if (!pairs) return null;
    pairs.sort((left, right) => left[0] - right[0]);
    const x = [];
    const y = [];
    const counts = [];
    for (const [coordinate, intensity] of pairs) {
      const last = x.length - 1;
      if (last < 0 || coordinate !== x[last]) {
        x.push(coordinate);
        y.push(intensity);
        counts.push(1);
      } else if (isTimeSeries(kind)) {
        counts[last] += 1;
        // Duplicate times are repeated observations within this run, rather
        // than extra replicates. Their arithmetic mean represents that time.
        y[last] += (intensity - y[last]) / counts[last];
      } else {
        // Separate centroid observations at exactly the same m/z contribute
        // additively to that run's spectrum.
        y[last] += intensity;
      }
    }
    if (!y.every(finite)) return null;
    return { x, y, name: spectrum.name || spectrum.path || '', path: spectrum.path || '' };
  }

  function summarize(group, kind) {
    const members = group.spectra.map((spectrum) => prepareMember(spectrum, kind)).filter(Boolean);
    const requestedCount = group.spectra.length;
    const usableCount = members.length;
    const countLabel = usableCount === requestedCount ? String(usableCount) : `${usableCount}/${requestedCount}`;
    const info = {
      groupName: group.name,
      label: `${group.name} (n=${countLabel})`,
      requestedCount,
      usableCount,
      memberNames: group.spectra.map((spectrum) => spectrum.name || spectrum.path || ''),
      memberPaths: group.spectra.map((spectrum) => spectrum.path || ''),
      usableMemberNames: members.map((member) => member.name),
      usableMemberPaths: members.map((member) => member.path),
      commonRange: null,
      pointCount: 0,
      alignment: 'Pointwise linear interpolation on the union of coordinates within the common range; no extrapolation or retention-time alignment.',
      status: 'empty',
      message: 'No usable replicate data. This group is not plotted.',
    };
    if (!usableCount) return { trace: null, info };

    let start = -Infinity;
    let end = Infinity;
    for (const member of members) {
      start = Math.max(start, member.x[0]);
      end = Math.min(end, member.x[member.x.length - 1]);
    }
    if (start > end) {
      info.status = 'disjoint';
      info.message = 'Usable replicates have no common coordinate range. This group is not plotted.';
      return { trace: null, info };
    }

    // Retain every member's profile vertices. Exact coordinate identity avoids
    // rounded timestamp joins and changes to high-resolution m/z positions.
    const gridValues = new Set([start, end]);
    for (const member of members) {
      for (const x of member.x) if (x >= start && x <= end) gridValues.add(x);
    }
    const x = Array.from(gridValues).sort((left, right) => left - right);
    const mean = new Array(x.length).fill(0);
    const m2 = new Array(x.length).fill(0);
    members.forEach((member, memberIndex) => {
      let left = 0;
      const count = memberIndex + 1;
      for (let index = 0; index < x.length; index += 1) {
        const target = x[index];
        while (left + 1 < member.x.length && member.x[left + 1] <= target) left += 1;
        let value = member.y[left];
        if (member.x[left] !== target) {
          const fraction = (target - member.x[left]) / (member.x[left + 1] - member.x[left]);
          value = (1 - fraction) * member.y[left] + fraction * member.y[left + 1];
        }
        const delta = value - mean[index];
        mean[index] += delta / count;
        m2[index] += delta * (value - mean[index]);
      }
    });
    const sd = usableCount > 1
      ? m2.map((value) => Math.sqrt(Math.max(0, value / (usableCount - 1))))
      : null;
    info.commonRange = [start, end];
    info.pointCount = x.length;
    info.status = usableCount === 1 ? 'singleton' : (usableCount < requestedCount ? 'partial' : 'ok');
    const skipped = requestedCount - usableCount;
    info.message = usableCount === 1
      ? 'One usable replicate; sample SD is unavailable.'
      : `Mean ± sample SD (n−1) from ${usableCount} usable replicates.`;
    if (skipped) info.message += ` ${skipped} of ${requestedCount} requested replicates had no usable data.`;
    return {
      info,
      trace: {
        label: info.label,
        x,
        mz: x,
        intensities: mean,
        sd,
        maxIntensity: maximum(mean),
        replicateCount: usableCount,
        requestedReplicates: requestedCount,
        memberNames: info.memberNames.slice(),
        memberPaths: info.memberPaths.slice(),
        groupName: group.name,
        commonRange: info.commonRange.slice(),
        alignment: info.alignment,
        derived: true,
      },
    };
  }

  function aggregate(spectra, assignments, kind = 'ms') {
    const entries = [];
    const named = new Map();
    (Array.isArray(spectra) ? spectra : []).forEach((spectrum, index) => {
      if (!spectrum || typeof spectrum !== 'object') return;
      const assigned = assignments && Object.prototype.hasOwnProperty.call(assignments, spectrum.path)
        ? assignments[spectrum.path] : '';
      const name = typeof assigned === 'string' ? assigned.trim() : '';
      if (!name) {
        const trace = independentTrace(spectrum, kind, index);
        if (trace) entries.push({ trace });
        return;
      }
      if (!named.has(name)) {
        const group = { name, spectra: [] };
        named.set(name, group);
        entries.push({ group });
      }
      named.get(name).spectra.push(spectrum);
    });
    const traces = [];
    const groups = [];
    for (const entry of entries) {
      if (entry.trace) traces.push(entry.trace);
      else {
        const { trace, info } = summarize(entry.group, kind);
        groups.push(info);
        if (trace) traces.push(trace);
      }
    }
    return { traces, groups };
  }

  return { aggregate };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = timeChangeReplicates;
