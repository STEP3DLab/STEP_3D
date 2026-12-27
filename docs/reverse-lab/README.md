# Reverse Lab — open-source 3D scan and CAD assessment
[MIT-licensed](LICENSE) browser-first platform for reverse-engineering tasks and transparent expert assessment in skills competitions. This is an independent project, not an official WorldSkills or «Профессионалы» marking system.

## Для кого / Use cases

Reverse Lab — открытая платформа автоматизированной диагностики 3D-сканов и CAD/STL в реверсивном инжиниринге. Она помогает экспертам конкурсов профессионального мастерства (по подходам WorldSkills и чемпионата «Профессионалы») формировать критерии, сравнивать геометрию, проверять выбранные контрольные точки, выявлять дефекты сетки и сохранять воспроизводимый протокол.

- Образование: реверсивный инжиниринг, инженерный дизайн (САПР), цифровая метрология, аддитивные технологии, учебные и независимые конкурсные задания.
- Предприятия: предварительный геометрический контроль и диагностика 3D-данных, документирование отклонений, подготовка экспертного заключения. Не замена аттестованного метрологического контроля.

For skills competitions, technical colleges, training centers, engineering teams and industrial quality departments: automated 3D point-cloud and STL/CAD comparison, geometric deviation analysis, reference-site visibility, mesh topology diagnostics and configurable expert assessment. Not affiliated with or certified by WorldSkills or «Профессионалы», and not an official scoring or metrology system.

[О платформе / About Reverse Lab](https://step3dlab.github.io/STEP_3D/reverse-lab/about.html)

## Быстрый старт · 0.15

[Сравнение двух STL](https://step3dlab.github.io/STEP_3D/reverse-lab/) · [Свои файлы](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=empty) · [Пример с пропущенным выступом](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=tab) · [Скан GigaBot](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=giga)

- Для сравнения пары STL загрузите работу и эталон, укажите единицы, задайте порог в миллиметрах. Подтвердите совпадение систем координат или укажите реперы. При отсутствии эталона доступна диагностика одной сетки.
- Два направления отвечают на разные вопросы. «Работа → CAD» показывает, насколько выборка на работе близка к эталону. «CAD → работа» помогает увидеть пропуски на работе. В каждой выборке 4 096 точек. Числа рядом со шкалами обозначают долю точек в допуске. Цвет на карте зависит от отношения расстояния к порогу.
- Для проверки конкретной детали откройте «Подготовить эталон», укажите точки вручную на гранях CAD или доверьте распределение программе. Нажмите «Привязать точки к заданию». Можно также загрузить собственный файл CSV с заголовком `x,y,z` или PLY в системе координат CAD.
- При сравнении STL программа вычисляет расстояние от каждой такой точки до обеих сеток. Если расстояние до CAD превышает радиус контроля, точку нужно проверить. Для остальных программа сравнивает расстояние до работы с порогом. Нажмите на номер в таблице, чтобы увидеть положение точки на карте. Контрольные точки не меняют баллы выборки.
- В примере «Пропущенный выступ» обе выборки дают 100 % при допуске 0,15 мм. У работы отсутствует выступ площадью 0,5 мм². Точка №1 показывает 1 мм до работы и 0 мм до CAD. Это ограничение дискретной выборки. Проверка отдельной точки также не гарантирует соответствие окружающей поверхности.

### Как проверить серию работ

1. Загрузите эталон STL и укажите единицы. В «Критериях задания» выберите шаблон для облака или пары STL. Заполните все пороги, распределите 100 баллов и укажите критические условия.
2. Если в задании для STL есть контрольные точки, включите их в задание и задайте радиус привязки. Привяжите выбранные файлы и зафиксируйте задание. Для передачи другому эксперту скачайте пакет задания. При повторном импорте проверьте настройки и зафиксируйте их снова.
3. Откройте «Серия работ». Выберите до 50 уже совмещённых работ на один эталон, укажите общие единицы и подтвердите совмещение. Работы STL и облака PLY/CSV проверяются отдельными сериями. Совмещение по реперам доступно в одиночной проверке.
4. Нажмите «Проверить серию». Программа обрабатывает файлы последовательно. Точные копии получают ссылку на первую работу, ошибки отдельного файла не останавливают серию. После остановки можно выгрузить обработанную часть с пометкой о незавершённой серии.
5. Сохраните CSV или JSON. В них есть коды работ по порядку выбора и SHA-256, без имён файлов и геометрии. Сопоставление кода с именем доступно на экране до очистки. В режиме одной работы «Заключение эксперта» добавляет код, решение и комментарий в полный отчёт JSON и печать. Полный индивидуальный отчёт содержит имена файлов, координаты и геометрию. Сохраняйте его до смены данных.

Для работы без сети скачайте [автономную версию](https://step3dlab.github.io/STEP_3D/reverse-lab/offline.html) через меню приложения. Примеры, стили и вычислительный модуль встроены. Не открывайте исходный `index.html` через file://. Для исходников используйте локальный HTTP-сервер.

## Run
Open the [public application](https://step3dlab.github.io/STEP_3D/reverse-lab/). The T-LESS mesh example opens automatically. Choose «Свои файлы» for STL/STL or PLY/CSV + STL, or add control-point data independently. Use a static HTTP server for local development (e.g. `python -m http.server 8000` from this folder). No API key, account or backend is needed; uploaded files are processed on the user's device.

## Development / reproducible build
The view-only module `expert-table.mjs` has no geometry or scoring dependencies. Browser entry `app.mjs` uses ES modules; `core.mjs` owns the diagnostic algorithms. Run `python build-offline.py` from this directory to generate the classic worker and standalone HTML from the same public source and demo data. The build is deterministic, checks expected source transformations, and does not send files to a server. The map lives in `inspection.mjs` and the serial local queue in `batch.mjs`. Both modules work without external libraries. Keep the two deployed directories `reverse-lab/` and `docs/reverse-lab/` identical. Rebuild and commit both `worker.js` and `offline.html` after source changes.

```sh
python3 build-offline.py
for suite in test*.mjs test*.cjs; do node "$suite" || exit 1; done
# Optional end-to-end checks with Playwright for Python and Chromium installed
python3 test-browser.py
```

The optional browser suite starts only a local HTTP server and also exercises the standalone application with network access disabled. Set CHROMIUM_PATH to use a specific local executable. Run the JS suites with modern Node.js (tested with Node 24).

## Current functionality
- Diagnostic scan intake, explicit units, unsigned scan-to-STL distances (RMS, P95, maximum and threshold fraction).
- Proper rigid landmark registration with separate check correspondence points.
- Distinct control-point visibility: uploaded sites, automatic deterministic area-stratified sampling of all supplied STL triangles, or manual expert picks on the displayed CAD facets. Each selected site has coordinates, triangle ID/barycentric coordinates, nearest scan point distance within the declared radius, and observed/missing/boundary status. Manual points can be named, removed and exported.
- Orthographic interactive 3D inspection, separate scan/CAD/overlay, source hashes and JSON/CSV/print reports.
- Resource limits, explicit missing evidence, diagnostic rather than certified physical accuracy or final competition grade.

## Assignment criteria (v0.8)
Experts can draft, import/export and lock a 100-point diagnostic rubric, binding the exact STL/reference-site file hashes and units. Threshold, weight and critical status are editable before lock. The protocol is explicit about missing data and whether the rubric was locked before the current run. An illustrative demo is not an official competition scale. Selected points can be exported as a reusable x,y,z reference CSV. The file-based prototype has no server signature or jury authentication.

## CAD-only assignment preparation (v0.9)
Select an STL and its units, then choose «Подготовить задание по STL». This mode ignores a selected participant scan, renders only CAD and assigns automatic or manual control sites without declaring them measured. Export the validated CSV or bind it to a draft rubric with «Привязать точки к заданию». Set a coverage rule and its weight, freeze the rubric and then load/assess a participant scan using the exact same reference. The CAD preparation report has no score, comparison or observed/missing claims.

## Portable assignment package (v0.10)
Once locked, an assignment can be exported as a self-contained JSON package with the exact reference STL (up to 8 MiB) and bound control-point CSV/PLY (up to 2 MiB). The participant scan and previous results are not included. Import validates canonical base64, geometry, exact SHA-256 hashes, size and units before replacing the current files; it reopens the rubric as a draft for review and re-locking. The package checks integrity, not organizer identity or time of creation. Multiple differing thresholds/radii need separate evaluation runs; criteria for other values remain UNKNOWN. The existing rubric-only JSON remains available for large references.

## Reference STL topology (v0.11)
Exact-coordinate welding on raw STL coordinates, exact binary64 collinearity, unoriented duplicate count, edge incidence/orientation, edge- and vertex-connected face components, vertex links (cycle or path). Incidence is computed after excluding exact degenerate and duplicate copies. CAD-only mode reports malformed surface topology and disables control-point preparation when triangles are unsuitable for distance calculations. This is diagnosis of the reference, not a participant score, a proof of solid validity, or a self-intersection check.

## Efficient expert review (v0.12)
Result metrics and the criterion protocol summary precede the detailed 3D view. Control-point tables are collapsed by default and use the pure presentation-only `expert-table.mjs` paginator (20 per page, filters by observation state). Manual labels and removal operate on the original rows, never filtered indices. CSV/JSON preserve all points, regardless of filter or page. The visible table is a review aid rather than the authoritative result.

## Surface-to-surface STL mode (v0.13)
Upload the participant/reconstructed STL in the scan slot and an optional reference STL. With explicit units and alignment, compare both directions using 4096 deterministic equal-area strata per surface; unsigned nearest-triangle distances give sample RMS, P95, maximum and fraction within tolerance. The reverse direction exposes missing areas in the input tessellation even when the forward direction is near zero. Report topology for both meshes. Exact duplicates and degenerate facets are rejected for comparison; use CAD-only diagnosis to inspect such files. The source samples are not raw measurements, reference-site observation is unavailable, the existing point-cloud rubric reports UNKNOWN, and continuous Hausdorff/solid validity/CAD tessellation error remain unestablished. Built-in synthetic half-plane demo shows the distinction. A second real example uses the full reconstructed T-LESS object 19 surface (23,304 original triangles) and the CAD tessellation (4,692 triangles) in published model frames. See [provenance](example/tless19-surface-source.json).

## Local review tools (v0.15)

Work with all 8,192 directed sample rows in the interactive map, export full precision CSV, or review up to 1,000 supplied points independently of the global samples. The optional rubric object `surface_sites` binds `reference_sha256`, `reference_mm_per_unit` and `radius_mm`. Its status is separate from the sampled score. A positive match verifies the inputs only. Each site is compared to the work at the active distance tolerance recorded in the report. Point evidence is distinct from area conformity. The optional binding does not change legacy rubric hashes. The local queue processes up to 50 aligned files in order against one frozen rubric and checks hashes and units. Exported batch results contain anonymous work codes and content hashes, which can still be matched to the original files.

## Roadmap
Independent validation of registration and measurement uncertainty, region-based checks, STEP/B-Rep and parameter-rebuild tests.

## Data attribution
- GigaBot N46 v1, TU Wien: Osman Bodur, Tanmay Badhan, Sri Sai Malik Karthikeya Varma Bhupathiraju, Yigit Salih Emecen, Friedrich Bleicher. [DOI 10.48436/7qe6e-wmw04](https://researchdata.tuwien.ac.at/records/7qe6e-wmw04), CC BY 4.0. Converted finite, cropped real point map using published estimated pose; supplied STL unchanged; CAD face centroids derived separately. See [provenance](example/gigabot-source.json).
- T-LESS: T. Hodaň, P. Haluza, Š. Obdržálek, J. Matas, M. Lourakis, X. Zabulis, WACV 2017, [dataset](https://cmp.felk.cvut.cz/t-less/), CC BY 4.0. Reconstructed RGB-D mesh vertices converted to PLY and source CAD triangulation converted to STL. See [provenance](example/source.json).
- Data license: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See [example data attribution and scope](example/README.md).

## License
Reverse Lab's original application code and associated software documentation are released under the [MIT License](LICENSE), SPDX: MIT. This license applies only to original Reverse Lab software in this directory (and the identical deployed mirror), not to third-party demo files, brand assets, trademarks, private research materials, or other projects in the repository. The demo datasets retain CC BY 4.0 attribution and license conditions. No trademark license is granted.

## Limitations
Visibility at a point is not area coverage; nearby measurements can be on a different face. Closest-point distances do not certify measurement uncertainty, signed surface error, CAD design intent or competence. Demo poses are estimated; no independent metrological validation was performed. No STEP support in the browser yet.

## Separate STL contest criteria (v0.14)

Choose **Пример · две STL** or add explicit `surface_forward_*` / `surface_reverse_*` metrics. Forward is submission → reference; reverse is reference → submission. RMS, P95, sampled maximum and percentage within the fixed threshold are independent. Rules bind the exact reference STL SHA-256, units, method `bidirectional-surface-sampling-v1` and 4096 samples per direction; the within rule also binds its tolerance in millimetres. An old point-cloud rubric is never silently converted. Missing or incompatible evidence is UNKNOWN, not zero. Critical rules remain separate from total points. The existing numerical threshold convention is inclusive, diagnostic only; no continuous Hausdorff bound, physical visibility or formal metrological conformity is inferred. The included sample rubric is illustrative, not an official competition scheme. Freeze before participant analysis and export an assignment package if needed.

A tiny edge-connected 0.5 mm² tab on a 10,000 mm² open panel is the explicit adversarial fixture: 4,096 area-stratified samples can miss a 1 mm tab entirely. Reordering identical STL facets can change which points are sampled. Both cases are tested in `test-small-feature.mjs`. A 100% sampled score is not continuous or critical-region conformance; the report retains `critical_region_evidence: NOT_EVALUATED`, `final_conformity: UNKNOWN` and requires separate expert review.
