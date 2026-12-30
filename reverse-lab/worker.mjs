import { analyzeSubmission } from './core.mjs';
import { createHeatRenderer } from './heatmap.mjs';
import { inspectMeshFeatures } from './supplemental.mjs';
import { classifySigned } from './signed.mjs?v=230';
let renderHeat;
self.onmessage = async ({ data }) => {
  try {
    if (data.boot) {
      self.postMessage({ ready: true });
      return;
    }
    if (data.signed) {
      const signed = classifySigned(data.cad, data.samples, data.topology, (done,total) =>
        self.postMessage({ progress: { done, total } })
      );
      self.postMessage({ signed });
      return;
    }
    if (data.inspectFeatures) {
      const features = inspectMeshFeatures(data.meshes, data.threshold, (done, total) =>
        self.postMessage({ progress: { done, total } })
      );
      self.postMessage({ features });
      return;
    }
    if (data.heat) {
      if (data.meshes) renderHeat = createHeatRenderer(data.meshes);
      const frame = renderHeat(data.heat);
      const transfers = [frame.depth.buffer, frame.distance.buffer, frame.pixels.buffer];
      if (data.heat.split) {
        // Identical projection and pixel grid. Only the two input meshes swap places.
        const other = renderHeat({ ...data.heat, group: 1 - data.heat.group });
        frame.other = other;
        transfers.push(other.depth.buffer, other.distance.buffer, other.pixels.buffer);
      }
      self.postMessage(frame, transfers);
      return;
    }
    const report = await analyzeSubmission(data);
    self.postMessage({ report }, report.map_geometry?.map((a) => a.buffer) ?? []);
  } catch (err) {
    self.postMessage({ error: err.message });
  }
};
