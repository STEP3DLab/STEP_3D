import { analyzeSubmission } from './core.mjs';
import { createHeatRenderer } from './heatmap.mjs';
let renderHeat;
self.onmessage = async ({ data }) => {
  try {
    if (data.heat) {
      if (data.meshes) renderHeat = createHeatRenderer(data.meshes);
      const frame = renderHeat(data.heat);
      self.postMessage(frame, [frame.depth.buffer, frame.distance.buffer, frame.pixels.buffer]);
      return;
    }
    const report = await analyzeSubmission(data);
    self.postMessage({ report }, report.map_geometry?.map((a) => a.buffer) ?? []);
  } catch (err) {
    self.postMessage({ error: err.message });
  }
};
