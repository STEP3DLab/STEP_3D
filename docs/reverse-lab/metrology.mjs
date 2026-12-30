import { inspectVolumes } from './volume.mjs?v=230';
function volumeEvidence(report) {
  const v = report.volumes;
  if (!v) return [];
  if (v.reason) return [{ name: 'Объём по сеткам', value: v.reason, unit: '' }];
  const fmt = (x) => x.toLocaleString('ru-RU', { maximumSignificantDigits: 8 });
  return [
    { name: 'Объём работы', value: fmt(v.work_mm3), unit: 'мм³' },
    { name: 'Объём CAD', value: fmt(v.cad_mm3), unit: 'мм³' },
    { name: 'Разность · работа − CAD', value: fmt(v.delta_mm3), unit: 'мм³' },
    { name: 'Разность относительно CAD', value: fmt(v.delta_percent), unit: '%' },
    { name: 'Ограничения', value: v.warning, unit: '' },
  ];
}
import { renderSectionTools, sectionEvidence } from './sections-ui.mjs?v=230';
import { renderSignedTools, signedEvidence } from './signed-ui.mjs?v=230';
import { renderDatumTools } from './datum-ui.mjs?v=230';
import { renderVerification, verificationEvidence } from './verification.mjs?v=230';

export function metrologyEvidence(report, privateMode = false) {
  const entries = [];
  const reg = report.registration;
  if (reg?.method === 'datum_planes') {
    entries.push({
      name: 'Базирование A / B / C',
      value: 'Три пары плоскостей · без изменения масштаба. Нужна проверка выбора баз.',
      unit: '',
    });
    const fmt = (x) => Number(x.toPrecision(7)).toString().replace('.', ',');
    reg.planes.forEach((plane, i) => {
      const name = 'База ' + plane.id;
      entries.push(
        {
          name: name + ' · треугольники от 0',
          value: 'Работа ' + reg.spec.source[i] + ' · CAD ' + reg.spec.target[i],
          unit: '',
        },
        { name: name + ' · RMS / макс.', value: fmt(plane.rms_mm) + ' / ' + fmt(plane.max_mm), unit: 'мм' },
        { name: name + ' · угол нормалей', value: fmt(plane.angle_deg), unit: '°' }
      );
    });
  }
  entries.push(
    ...volumeEvidence(report),
    ...sectionEvidence(report),
    ...signedEvidence(report),
    ...verificationEvidence(report, privateMode)
  );
  return entries;
}
export function previewDatumSelection(geometry, apply, cancel) {
  const $ = (id) => document.getElementById(id);
  const modal = $('datumDialog'),
    root = $('datumTools');
  modal.append(root);
  let done = false;
  const finish = (spec) => {
    if (done) return;
    done = true;
    modal.oncancel = modal.onclose = $('ddClose').onclick = null;
    modal.close();
    root.replaceChildren();
    $('datumWrap').prepend(root);
    if (spec) apply(spec);
    else cancel();
  };
  modal.oncancel = (e) => {
    e.preventDefault();
    finish();
  };
  modal.onclose = $('ddClose').onclick = () => finish();
  modal.showModal();
  modal.scrollTop = 0;
  try {
    renderDatumTools({ root, geometry, report: {}, apply: finish });
  } catch (e) {
    finish();
    alert(e.message);
  }
}
let clearMetrology;
export function renderMetrology(report, geometry, createWorker, apply, undo, initial, changed) {
  clearMetrology?.();
  clearMetrology = null;
  const $ = (id) => document.getElementById(id);
  const panel = $('metrologyPanel'),
    close = $('mtClose'),
    jump = $('toMetro');
  const tabs = [...panel.querySelectorAll('[data-mt]')];
  const meshes = !!report?.surface_comparison?.reference_to_source && geometry?.length === 2;
  panel.hidden = jump.hidden = !report?.comparison || !!report.cad_only;
  if (panel.hidden) return;
  const volume = $('mtVolume');
  volume.hidden = !meshes;
  volume.open = false;
  $('mtVolumeData').replaceChildren();
  $('mtVolumeDelta').textContent = '';
  const refreshVolumes = () => {
    if (!meshes || disposed) return;
    report.volumes = inspectVolumes(geometry, report);
    const rows = volumeEvidence(report);
    const host = $('mtVolumeData');
    host.replaceChildren();
    const text = rows.pop();
    if (!text) return;
    $('mtVolumeDelta').textContent = rows.length
      ? 'Δ ' + rows[2].value + ' мм³  ·  ' + rows[3].value + ' %'
      : 'Проверьте сетки';
    for (const r of rows) {
      const cell = document.createElement('div'),
        label = document.createElement('span'),
        value = document.createElement('strong');
      label.textContent = r.name;
      value.textContent = r.value + ' ' + r.unit;
      cell.append(label, value);
      host.append(cell);
    }
    const note = document.createElement('p');
    note.textContent = text.value;
    host.append(note);
  };
  volume.ontoggle = () => {
    if (volume.open && !report.volumes) refreshVolumes();
  };
  const loaded = new Map();
  let active = null,
    disposed = false;
  $('mtCaption').textContent = meshes
    ? 'Проверьте геометрию и добавьте измерения в отчёт. Баллы выставляет эксперт.'
    : 'Сверьте повторные измерения с независимым значением. Для сечений, знаковой карты и баз нужны две поверхности STL или STEP.';
  const choose = (key) => {
    if (disposed) return;
    active = key;
    close.hidden = !key;
    for (const tab of tabs) {
      const selected = key === tab.dataset.mt;
      tab.setAttribute('aria-pressed', String(selected));
      $(tab.getAttribute('aria-controls')).hidden = !selected;
    }
    if (!key) return;
    if (meshes && !report.volumes) refreshVolumes();
    if (loaded.has(key)) {
      window.dispatchEvent(new Event('resize'));
      return;
    }
    const root = $(
      { sections: 'sectionTools', signed: 'signedTools', datums: 'datumTools', control: 'checkTools' }[key]
    );
    const render = {
      sections: renderSectionTools,
      signed: renderSignedTools,
      datums: renderDatumTools,
      control: renderVerification,
    }[key];
    let prevSigned = report.signed_deviations;
    let ready = false;
    try {
      const clean = render({
        root,
        report,
        geometry,
        createWorker,
        apply,
        changed: () => {
          if (key === 'signed' && report.signed_deviations?.status === 'BLOCKED') refreshVolumes();
          if (!disposed && ready && (key !== 'signed' || prevSigned)) changed?.();
          prevSigned = report.signed_deviations;
        },
      });
      ready = true;
      loaded.set(key, () => {
        clean?.();
        root.replaceChildren();
      });
    } catch (error) {
      root.textContent = 'Не удалось открыть инструмент. ' + error.message;
    }
  };
  for (const tab of tabs) {
    tab.hidden = !meshes && tab.dataset.mt !== 'control';
    tab.onclick = () => choose(tab.dataset.mt);
  }
  $('undoDatum').hidden = !undo || !apply || report.registration?.method !== 'datum_planes';
  $('undoDatum').onclick = () => apply?.(null);
  close.onclick = () => {
    const p = active;
    choose(null);
    tabs.find((t) => t.dataset.mt === p)?.focus();
  };
  const first = meshes ? 'sections' : 'control';
  jump.onclick = () => {
    if (!active) choose(first);
  };
  clearMetrology = () => {
    disposed = true;
    volume.ontoggle = null;
    loaded.forEach((fn) => fn());
    loaded.clear();
    jump.onclick = close.onclick = $('undoDatum').onclick = null;
    for (const tab of tabs) tab.onclick = null;
  };
  choose(null);
  if (initial)
    requestAnimationFrame(() => {
      if (!disposed) {
        choose(meshes ? initial : first);
        jump.click();
      }
    });
}
