// CloudWatch embedded metric format: we write one JSON log line and CloudWatch turns it
// into metrics in the BlanketRun namespace. No PutMetricData call, so no added latency.
// https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch_Embedded_Metric_Format_Specification.html

export const NAMESPACE = 'BlanketRun';

const UNITS = { LatencyMs: 'Milliseconds' };

// Writes straight to stdout: Lambda's console.log adds a "time  requestId  INFO" prefix,
// and CloudWatch only reads a log line as metrics when the whole line is JSON.
let write = (line) => process.stdout.write(`${line}\n`);
export function setWriter(fn) { write = fn; } // tests capture the lines

// values: { MetricName: number }. Every metric is recorded without dimensions, so the
// dashboard can total it. split: { MetricName: { DimName: value } } also records that
// metric split by one dimension, e.g. ClaimRefused by Reason.
export function emit(values, split = {}) {
  try {
    const names = Object.keys(values).filter((name) => Number.isFinite(values[name]));
    if (!names.length) return;
    const def = (name) => ({ Name: name, Unit: UNITS[name] ?? 'Count' });
    const directives = [{ Namespace: NAMESPACE, Dimensions: [[]], Metrics: names.map(def) }];
    const dims = {};
    for (const [name, byDim] of Object.entries(split)) {
      if (!names.includes(name)) continue;
      directives.push({ Namespace: NAMESPACE, Dimensions: [Object.keys(byDim)], Metrics: [def(name)] });
      Object.assign(dims, byDim);
    }
    const line = { _aws: { Timestamp: Date.now(), CloudWatchMetrics: directives }, ...dims };
    for (const name of names) line[name] = values[name];
    write(JSON.stringify(line));
  } catch {
    // Metrics never break a request.
  }
}

// The one-metric form from the v2 plan, for anyone who just needs a counter.
// usage: metric('ClaimRefused', 1, { Reason: 'BUNDLE_TAKEN' })
export function metric(name, value, dims = {}) {
  emit({ [name]: value }, Object.keys(dims).length ? { [name]: dims } : {});
}
