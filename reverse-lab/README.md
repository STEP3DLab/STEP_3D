# Reverse Lab — open-source 3D scan and CAD assessment
[MIT-licensed](LICENSE) browser-first platform for reverse-engineering tasks and transparent expert assessment in skills competitions. This is an independent project, not an official WorldSkills or «Профессионалы» marking system.

## Для кого / Use cases

Reverse Lab — открытая платформа автоматизированной диагностики 3D-сканов и CAD/STL в реверсивном инжиниринге. Она помогает экспертам конкурсов профессионального мастерства (по подходам WorldSkills и чемпионата «Профессионалы») формировать критерии, сравнивать геометрию, проверять выбранные контрольные точки, выявлять дефекты сетки и сохранять воспроизводимый протокол.

- Образование: реверсивный инжиниринг, инженерный дизайн (САПР), цифровая метрология, аддитивные технологии, учебные и независимые конкурсные задания.
- Предприятия: предварительный геометрический контроль и диагностика 3D-данных, документирование отклонений, подготовка экспертного заключения. Не замена аттестованного метрологического контроля.

For skills competitions, technical colleges, training centers, engineering teams and industrial quality departments: automated 3D point-cloud and STL/CAD comparison, geometric deviation analysis, reference-site visibility, mesh topology diagnostics and configurable expert assessment. Not affiliated with or certified by WorldSkills or «Профессионалы», and not an official scoring or metrology system.

[О платформе / About Reverse Lab](https://step3dlab.github.io/STEP_3D/reverse-lab/about.html)

## Метрология · 0.23

[Два сечения](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=sections&v=230) · [Знаковая карта](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=signed&v=230) · [Базы](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=datums&v=230) · [Повторяемость](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=control&v=230) · [Сверка с VTK](https://step3dlab.github.io/STEP_3D/reverse-lab/validation.html)

Для модуля Д начните с пары моделей и укажите единицы. Проверьте назначение каждой поверхности и используйте способ совмещения из задания. Измерения из раздела «Метрология» попадают в индивидуальный отчёт. Для переноса в ведомость откройте «Оценочный лист», проверьте код работы и нажмите «Приложить измерения». После правки выберите «Обновить измерения». До трёх расчётов на работу. Решение принимает эксперт.

- **Базы A / B / C.** Три пары плоских связных участков на двух триангуляциях. Совмещение жёсткое, без масштаба. Нормаль A задаёт первое направление, проекция нормали B — второе. Сдвиг задают три уравнения по площадкам. Проверьте симметрию, порядок и ориентацию. Ограничение 2° между сопоставленными нормалями служит для отсечения несогласованных наборов. Оно не задаёт допуск изделия. Для шумного скана может не найтись подходящих плоских участков. Невязки по выбранным базам не заменяют независимый контроль. В зафиксированной серии смена баз недоступна.
- **Сечения А и Б.** Общая плоскость XY, XZ, YZ или плоскость по нормали и смещению от начала координат. Пересечение всех треугольников, габариты, контуры, размеры между привязанными точками. Проверяйте предупреждения о касании и неоднозначных линиях. SVG, CSV, печать A4 с обоими сечениями. Все значения STEP относятся к аппроксимации.
- **Карта со знаком.** Выборка из 4 096 точек работы. Абсолютное расстояние до CAD и определение стороны по трём согласованным лучам. Плюс снаружи, минус внутри. У нуля и при расхождении решений направление не назначается. Нужен замкнутый ориентированный однокомпонентный эталон. Это выборочные экстремумы. Показаны до девяти пиков, включая вариант с разнесением по участкам. CSV и PNG. Порог карты не меняет исходный протокол.
- **Объём.** Для двух подходящих сеток — сумма ориентированных объёмов тетраэдров с компенсацией погрешности суммирования, абсолютная и относительная разности. Известные дефекты блокируют вывод чисел. Все возможные самопересечения не исключены.
- **Контроль размера.** Введите независимое значение и 2–5 000 повторов одного размера в мм. Записываются среднее, смещение, выборочное СКО, размах, RMS разностей. Для решения по среднему задайте предел и внешнюю расширенную неопределённость разности U. Внутри при |смещение| + U ≤ предел, снаружи при |смещение| − U > предел, иначе требуется проверка. Нет U или предела — только статистика. Повторы и источник добавляются в JSON и CSV. В обезличенной печатной копии название и источник скрыты.
- **Очередь.** Для первых подходящих пар хранятся временные результаты в памяти текущей серии. До восьми записей с ограничением по размеру. При открытии повторно сверяются SHA-256 исходных данных, масштаб, способ совмещения, порог и контрольные точки. Правки не меняют исходный расчёт. Для остальных работ выполняется обычный пересчёт.

### Проверка воспроизводимости

Соберите проект командой `python build-offline.py`. Для вычислений запустите `node test-datum.mjs`, `node test-sections.mjs`, `node test-signed.mjs`, `node test-volume.mjs`, `node test-verification.mjs` и `node test-batch.mjs`. Сценарии Chromium — `test-metrology-ux.py`, `test-datum-ux.py`, `test-signed-ux.py`, `test-queue-ux.py`. Требуются Python, Playwright, Chromium и openpyxl. Путь к браузеру можно передать в CHROMIUM_PATH.

Для независимой сверки возьмите архив GigaBot N46 v1 из [TU Wien](https://doi.org/10.48436/7qe6e-wmw04), установите NumPy, SciPy, VTK и Node.js. Выполните `python benchmark-physical.py /path/to/gigabot_n46_v1.zip` и сравните с [сохранённым результатом](physical-check.json). 19 непустых кадров, 36 069 точек после пространственной обрезки, расстояния до эталона сверены с vtkStaticCellLocator. Это проверка вычислений на реальных данных. Из неё нельзя получить погрешность сканера. [Авторы и лицензия](example/gigabot-source.json).

## Оценочный лист · 0.23

[Открыть форму](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=sheet&v=230) · [Аудит и инструкция для жюри](https://step3dlab.github.io/STEP_3D/reverse-lab/audit.html)

Встроенный профиль РЭ 2026 по реверсивному инжинирингу содержит 6 критериев, 10 субкритериев и 159 аспектов. Подписи и подсказки сокращены. Для работы на конкретном этапе используйте исходный XLSX с колонками A–I из комплекта задания. Проверьте столбец I с главным экспертом. В опубликованной таблице 13 числовых максимумов расходятся с текстами начисления. Фиксация схемы локальна. Официальную форму берите в ЦСО.

1. Загрузите схему либо выберите встроенный профиль. Укажите реквизиты, группу и код. Пустой бланк можно скачать до фиксации.
2. Зафиксируйте схему и вносите баллы. Отсутствие оценки и ноль учитываются раздельно. Три отметки 0–3 с разбросом больше единицы требуют переоценки. Рабочий пересчёт округляет до сотых произведение максимума и суммы отметок, делённое на 9.
3. При необходимости приложите до трёх расчётов. У каждого кода свой набор измерений, отметок и замечаний. Никакой автоматической конверсии процентов в конкурсные баллы.
4. Выгрузите XLSX с методикой, сводкой, расчётами и подписями. Отдельно сохраните JSON геометрической проверки. Перед закрытием вкладки скачайте листы для каждого кода. Заполненные листы не импортируются обратно.

JSZip 3.10.1 включён локально, [лицензии](vendor/NOTICES.md). Клиенту и автономной сборке не нужен CDN. Новые проверки используют Node, Python, openpyxl и Playwright. Для дополнительного прогона на своей книге РЭ 2026 можно задать CRITERIA_XLSX, исходник остаётся на устройстве.

## Рабочее место эксперта

[Открыть проверку](https://step3dlab.github.io/STEP_3D/reverse-lab/?v=230) · [Карта без загрузки моделей](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=tab&v=230) · [Полная автономная версия](https://step3dlab.github.io/STEP_3D/reverse-lab/offline.html?v=230)

- Основная страница сразу открывает выбор файлов. Для пробы нажмите «Карта отклонений» или «Ведомость на 4 работы». Тяжёлый [пример T-LESS](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=tlessSurface) загружается по запросу.
- Для двух моделей выберите «Загрузить пару», проверьте порядок и единицы файлов. Если устройство разрешает выбрать только один файл, воспользуйтесь отдельными карточками работы и эталона. Укажите способ совмещения. Итоговый отчёт откроется автоматически.
- Введите порог как 0,05 или 0.05. Если проверяли работы в более ранних версиях с запятой, сверьте фактический порог в отчёте с заданием. При расхождении повторите проверку серии по одной шкале.
- Если при запуске браузер не смог загрузить приложение или стили, на экране запуска появится ссылка на автономную версию. Предварительно скачанный HTML откройте в браузере с включённым JavaScript и Web Crypto. Для прокрутки страницы на низком сенсорном экране проведите по полосе справа от карты.


[Учебная ведомость на четыре работы](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=contest) · [Кронштейн с автосовмещением](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=icp) · [Отверстия на пластине STEP](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=step)

### Проверка модели и сверка решений в версии 0.20

1. Откройте [пример с пропущенным выступом](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=tab). На работу и CAD приходится по 4 096 точек выборки. Обе доли в допуске равны 100 %. Нажмите «Сетка · до 1 мм». Маркер укажет на вершину отсутствующего выступа в точке (0,5 / −1 / 0) мм. Четыре превышения на сетке CAD относятся к одному выступу. Контрольная точка №1 даёт независимую проверку того же места.
2. Для своих двух поверхностей откройте «Мелкие детали» и нажмите «Проверить сетки». Для каждого направления программа проверяет вершины, середины рёбер и центры треугольников. Совпадающие координаты учитываются один раз внутри каждой группы. Вычисляется кратчайшее расстояние до треугольников другой сетки после совмещения. Расстояния без знака, граница допуска включена. Сетка STEP зависит от триангуляции. Результаты не зависят от ракурса карты. Это максимум среди проверенных точек. Он может быть меньше истинного расстояния Хаусдорфа. Для ответственных зон заранее задайте контрольные точки.
3. Расчёт выполняется локально в фоновом потоке. Ограничение для каждой сетки — 100 000 треугольников. При отмене или превышении лимита вычислений частичные результаты отбрасываются. После завершения сохраните индивидуальный JSON или PDF. Поле `feature_inspection` содержит порог, две группы направлений в порядке «работа → CAD», «CAD → работа», счётчики по типам точек и координаты максимума. При превышениях, во время расчёта или после его прерывания быстрый зачёт скрыт. Критерии и баллы не меняются.
4. В «Гистограмме» сравните распределения и задайте пробный порог. Можно выбрать интервал мышью или клавишами со стрелками. F-мера равна 2PR / (P + R), где P и R — доли точек двух исходных выборок в пределах пробного порога. При нулевой сумме принимается 0. В CSV сохраняются интервалы, счётчики и оба порога. Опыт с порогом не изменяет данные протокола. Даже F-мера 100 % не исключает пропуск мелкой детали.
5. В [учебной ведомости](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=contest) раскройте «Сверка ведомости». Проверьте незаписанные черновики, обоснования, блокировки и разделённые места. Выберите код, чтобы перейти к работе. В JSON решений, CSV и печатную ведомость входят только записанные решения. Для сохранения дополнительных измерений приложите индивидуальный отчёт.

### Открытые проекты и применённые методы

- [MeshLab / PyMeshLab](https://pymeshlab.readthedocs.io/en/0.2.1/filter_list.html#hausdorff-distance) — отдельная проверка вершин и рёбер в дополнение к выборке по площади. В Reverse Lab добавлены также центры треугольников и фиксированный порядок обхода.
- [CloudCompare](https://www.cloudcompare.org/doc/wiki/index.php/Scalar_fields%5CShow_histogram) — согласованные цвета карты и гистограммы, накопленные доли и выгрузка CSV.
- [Open3D](https://www.open3d.org/docs/latest/python_api/open3d.t.geometry.TriangleMesh.html#open3d.t.geometry.TriangleMesh.compute_metrics) — гармоническое среднее двух долей совпадения. В Reverse Lab для равенства порогу действует общее правило ≤.
- [Moodle](https://docs.moodle.org/501/en/Assignment_settings#Use_marking_workflow) — раздельные этапы оценки и сверки перед публикацией. Сверка в Reverse Lab выполняется в текущей вкладке браузера.

Реализация самостоятельная. Новых внешних зависимостей нет.


### Быстрая проверка в версии 0.19

- Откройте [свои файлы](https://step3dlab.github.io/STEP_3D/reverse-lab/?start=empty) и выберите «Загрузить пару» или перетащите работу и эталон вместе. Проверьте их назначение, единицы и порог. При смене ролей единицы следуют за файлом, а способ совмещения нужно подтвердить заново. Для сравнения с реперами или контрольными точками используйте отдельные карточки.
- В сводке выберите направление сравнения. Кнопка «К максимуму» находит наибольшее расстояние в двух выборках. Кнопки со стрелками и клавиши [ и ] переходят между пространственно разнесёнными метками. Они помогают осмотреть модель. Количество меток не определяет количество дефектов. Возврат восстанавливает прежний вид.
- Нажмите «Показать на карте» в сводке, чтобы посмотреть размеры вне допуска и спорные элементы. В этом режиме доступны размеры с известным центром и нормалью. Для элемента без однозначной пары показано место на эталоне. Кнопка с номером и названием открывает соответствующую строку. В списке размеров доступны все результаты, в том числе без координат на карте.
- Используйте фильтры ведомости. «Приоритетные» показывает все работы, у которых есть замечания или блокировки и ещё нет решения. Комментарий можно дополнить фактом из расчёта. Проверьте подставленные значения перед записью. «В зачёт и далее» доступна только для работы с оценкой 100/100 без замечаний и черновика при выполнении проверок интерфейса. Решение принимает эксперт. Последнюю запись можно отменить.

#### Сколько нажатий требуется

Проверка в Chromium на двух учебных примерах. Каждая строка начинается с уже загруженной страницы. Для выбора из обычного раскрывающегося списка учтены два действия мышью — открыть список и нажать на вариант. Прокрутка, загрузка, чтение результатов и время работы эксперта не учитывались.

| Действие | 0.18 | 0.19 |
| --- | ---: | ---: |
| Пластина STEP. Открыть на карте размер №10 вне допуска | 3 | 1 |
| Пластина STEP. Приблизить максимальное отклонение двух выборок | 2 | 1 |
| Учебная ведомость. Показать работы с замечаниями | 2 | 1 |
| Открытая работа A002. Зачесть и перейти к следующей | 3 | 1 |

### Проверка серии

1. Откройте код работы в ведомости. В верхней части анализа видны балл, причины для проверки и прогресс жюри. Кнопка «К решению» возвращает к полям ввода из любого раздела. Решение для ведомости и индивидуальное заключение хранятся отдельно.
2. На карте двух поверхностей включите «Сравнить» или нажмите C в области карты. Слева показана работа, справа — CAD. Перетащите границу или выберите её клавишей Tab. Стрелки перемещают её, Shift увеличивает шаг, Home и End перемещают к краям, Enter возвращает в центр. Статистика относится к выбранному направлению выборки.
3. Для тренировки откройте пластину STEP и выберите вид XY. Переместите разделитель к правому краю. В правом верхнем углу пластины участник пропустил сквозное отверстие. При движении границы влево видно соответствующее отверстие на эталоне.
4. Нажмите на видимую поверхность, затем «В отчёт». Можно сохранить до 12 замеров. Нажатие на запись возвращает исходный ракурс и центрирует выбранную точку. Индивидуальный JSON содержит координаты, направление, расстояние, порог и шаг визуализации в миллиметрах на пиксель в поле `surface_probes`. Координаты относятся к системе сравнения. Эти замеры зависят от разрешения карты и служат для пояснений. Они не меняют исходную выборку и баллы.
5. В «Размеры» ищите номер строки, диаметр, радиус или значение. Сортируйте таблицу и используйте Alt+↑ и Alt+↓ для перехода между замечаниями. Откройте деталь на карте и вернитесь к выделенной строке. Последнюю правку допусков можно отменить.
6. В «PDF / Печать» проверьте состав протокола. По умолчанию имена файлов и тексты, введённые вручную, скрыты. Код серии и контрольные суммы остаются. Сокращения перечислены в шапке. Закладки замеров выводятся вместе с картой. При анонимной печати отключите колонтитулы в браузере.
7. Выберите решение жюри и заполните обоснование, если оно требуется. Ctrl+Enter или ⌘+Enter в этих полях записывает решение и открывает следующую доступную работу без решения в текущем фильтре. Незавершённый черновик виден в этой вкладке и не входит в выгрузку. До закрытия страницы скачайте JSON решений серии и нужные индивидуальные отчёты.

### Навигация

Переключайтесь между файлами, анализом, критериями и серией в боковом меню. На телефоне эти разделы доступны внизу экрана. Поиск по действиям и примерам открывается через Ctrl+K или ⌘K. В поиске используйте стрелки, Enter и Esc.

- На экране файлов нижняя кнопка ведёт к следующему незаполненному полю. Для STL вручную подтвердите единицы. Проверьте пометки учебных файлов до расчёта.
- В анализе нажмите на число размеров вне допуска или на число спорных измерений. Откроется соответствующий список. Если изменить допуски, сводка обновится. Баллы зафиксированного задания сохраняются.
- Разверните карту, выберите диапазон отклонений в легенде или перейдите к максимуму. Клавиша Esc возвращает к отчёту. На сложных сетках при ограничениях отрисовки разрешение изображения может уменьшиться. Расчёт расстояний и выгрузка обеих выборок не меняются.
- Кнопка «Другая работа» оставляет выбранный эталон, пороги и контрольные точки. Заново подтвердите совмещение. Индивидуальное заключение сохраните в JSON. Если изменили параметры до выгрузки, последний несохранённый отчёт можно скачать с экрана файлов до закрытия страницы или следующей замены.
- В ведомости найдите работу по коду, откройте её карту и вернитесь к той же строке. Кнопка «Далее» переводит к работе без решения. Введённые комментарии и решения хранятся в текущей вкладке. Для продолжения после закрытия сохраните JSON решений.

### До конкурса

1. Откройте «Свои файлы» и выберите эталон STL или STEP/STP. При импорте STEP программа читает единицы и переводит координаты в миллиметры. Для STL единицы выбирает эксперт.
2. Установите порог и при необходимости назначьте контрольные точки. Проверьте детали, образмерьте критические зоны в САПР и согласуйте метод совмещения. Функциональные базы могут требовать реперов или исходных координат.
3. Откройте «Критерии», выберите шаблон, уточните пороги и распределите 100 баллов. Привяжите эталон и зафиксируйте задание. Сохраните пакет, если он помещается в лимиты. Проведите пробный прогон на нескольких заранее проверенных моделях.
4. Для проверки без интернета сохраните автономный HTML и откройте его до начала конкурса. Проверьте версию на всех рабочих местах. Все вычисления выполняются на устройстве.

### На площадке

- Откройте «Серия работ». В одной очереди до 50 работ. Для сеток и облаков используйте отдельные серии. STEP совмещается с STL в одной серии при единицах STL в мм.
- Задайте исходное совмещение или ICP для всей серии. По коду работы открывается индивидуальная проверка с теми же порогами, исходными файлами и способом регистрации. Выберите строку измерения и «Показать на карте», чтобы найти отверстие, радиус или плоскость. Индивидуальное заключение входит в отчёт, решение о зачёте можно записать из анализа или в самой ведомости.
- Проверьте исходные результаты и внесите решения. Если есть предупреждения по размерам, контролям, совпадению сеток, точности триангуляции или ICP, укажите обоснование. При исключении работы без блокирующего условия также нужен комментарий. Критический провал, неизвестный балл, ошибка файла, неподтверждённое совмещение и точная копия блокируют зачёт. При несогласии с блокировкой проверьте исходные файлы и регламент.
- Статус «Итоговая» появляется только после полной серии и решений по всем строкам при наличии зачтённых работ. Рейтинг сортирует по убыванию баллов, при равенстве места делятся по схеме 1, 1, 3. При остановке серии места не присваиваются. Это правило приложения, применимость к регламенту определяет жюри.
- Выгрузите CSV ведомости и распечатайте её. Сохраните JSON решений до закрытия страницы. Для восстановления заново проверьте те же файлы в том же порядке с тем же заданием и импортируйте решения. Баллы берутся из повторного расчёта. Строки без хеша остаются на проверке. Подлинность автора решения контролирует организатор. Имена файлов в общей выгрузке отсутствуют, введённые экспертом поля сохраняются. Полный индивидуальный JSON может содержать геометрию и имена файлов.

### Точность и ограничения

| Проверка | Как читать результат |
| --- | --- |
| ICP | Жёсткое преобразование без масштаба и отражения. Поиск исходной ориентации, уточнение по расстояниям до граней и проверка на отложенной части той же работы. Неоднозначность, малая доля перекрытия и недостаток независимых направлений могут остановить проверку. Успешная сходимость не гарантирует верные базы. |
| STEP | До 16 МБ, один замкнутый B-rep или поддерживаемое фасеточное тело. Плоскости, цилиндры, конусы, отдельные сферические и тороидальные элементы с поддерживаемыми границами. Для сборок, произвольных сплайнов и сложных обрезок экспортируйте STL с известной точностью. Ограничение сетки составляет 100 тысяч треугольников. Номинальная хорда дуг 0,001 мм не является гарантией для всей модели. В пакет включается исходный файл до 8 МБ. |
| Цветовая карта | Для каждого видимого пикселя просматривается ближайшая грань второй модели. При повороте отображается быстрая выборка до окончания расчёта. Нажатие показывает координаты и абсолютное расстояние. Для обратной стороны измените ракурс. PNG сохраняет выбранную проекцию с легендой. |
| Размеры | Сравниваются габариты, внутренние окружности, внешние радиусы, положения осей, длины стенок, межосевые расстояния и участки плоскостей по сетке. Круглый контур не доказывает сквозной проход. При неустойчивом соответствии или грубой дискретизации нужна проверка. У облака доступны размахи наблюдаемых точек. Изменённые после расчёта допуски отмечаются в индивидуальном отчёте. |
| Баллы | В обе стороны используется по 4 096 фиксированных выборочных точек. Максимум выборки не ограничивает максимум по всей поверхности. Карта, отдельные размеры и контрольные точки помогают проверке и не изменяют замороженные баллы. При одинаковых координатах треугольников с разным порядком или заголовком приложение предупреждает эксперта. Совпадение геометрии само по себе не доказывает заимствование. |

На контрольной пластине 80 × 60 × 10 мм отсутствует отверстие Ø8 в точке (29, 19) и центральный диаметр увеличен с 24 до 25 мм. В тесте `test-step.mjs` сопоставлены 8 192 расстояния с аналитическим расчётом. Максимальное расхождение на этой паре 0,000995 мм, классификация при пороге 0,15 мм совпала во всех случаях. В `test-step.py` 16 тел сравниваются с Open CASCADE. Эти результаты характеризуют контрольные примеры. Для конкретного конкурса нужна проверка на эталонах организатора.

В учебной серии четыре варианта кронштейна получены умножением координаты Z на 1,01, 1,002, 1,025 и 0,999. Варианты, условия измерения и решения эксперта остаются разделены. Цель упражнения — проверить одинаковые места, переход к карте и восстановление решений до начала конкурса.


## Run
Open the [public application](https://step3dlab.github.io/STEP_3D/reverse-lab/). The file picker opens without downloading demo models. Select the T-LESS example from the menu, load your own models, or add control points independently. Use a static HTTP server for local development (e.g. `python -m http.server 8000` from this folder). No API key, account or backend is needed; uploaded files are processed on the user's device.

## Development / reproducible build
The view-only module `expert-table.mjs` has no geometry or scoring dependencies. Browser entry `app.mjs` uses ES modules; `core.mjs` owns the diagnostic algorithms. Run `python build-offline.py` from this directory to generate the classic app.js and app.css bundles, worker and standalone HTML from the same public source and demo data. The build is deterministic, checks expected source transformations, and does not send files to a server. The map lives in `inspection.mjs` and the serial local queue in `batch.mjs`. Both modules work without external libraries. Keep the two deployed directories `reverse-lab/` and `docs/reverse-lab/` identical. Rebuild and commit `app.js`, `app.css`, `worker.js` and `offline.html` after source changes.

```sh
python3 build-offline.py
for suite in test*.mjs test*.cjs; do node "$suite" || exit 1; done
# Optional end-to-end checks with Playwright for Python and Chromium installed
python3 test-jury-sheet.py
python3 test-sheet-export.py
python3 test-browser.py
python3 test-startup.py
python3 test-decimal-ux.py
python3 test-pair-interrupt.py
python3 test-touch-scroll.py
python3 test-contest.py
python3 test-measurements.py
python3 test-desk.py
python3 test-inspection-ux.py
python3 test-rubric-ux.py
python3 test-jury-ux.py
python3 test-judging.py
python3 test-compare-ux.py
python3 test-dimensions-ux.py
python3 test-print-ux.py
python3 test-map-focus.py
python3 test-queue-ux.py
python3 test-verdict-ux.py
python3 test-workbench-ux.py
python3 test-feature-ux.py
python3 test-distribution.py
python3 test-reconciliation.py
# Include tessellated STEP and T-LESS pairs in the supplemental checks
node test-supplemental.mjs --bench
# Additional independent solid checks require CadQuery 2.7
python3 test-step.py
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
Independent validation of registration and measurement uncertainty, region-based checks, expanded spline and assembly support, and parameter-rebuild tests.

## Data attribution
- Original bracket and plate teaching fixtures are distributed with the software under the MIT license. The `icp-source.json` and `plate-source.json` files specify the deliberate errors.
- The STEP triangulation in `step.mjs` incorporates [Mapbox Earcut 3.0.2](https://github.com/mapbox/earcut/tree/v3.0.2) under the ISC license. Its copyright and full license text remain in that source and both generated bundles.
- GigaBot N46 v1, TU Wien: Osman Bodur, Tanmay Badhan, Sri Sai Malik Karthikeya Varma Bhupathiraju, Yigit Salih Emecen, Friedrich Bleicher. [DOI 10.48436/7qe6e-wmw04](https://researchdata.tuwien.ac.at/records/7qe6e-wmw04), CC BY 4.0. Converted finite, cropped real point map using published estimated pose; supplied STL unchanged; CAD face centroids derived separately. See [provenance](example/gigabot-source.json).
- T-LESS: T. Hodaň, P. Haluza, Š. Obdržálek, J. Matas, M. Lourakis, X. Zabulis, WACV 2017, [dataset](https://cmp.felk.cvut.cz/t-less/), CC BY 4.0. Reconstructed RGB-D mesh vertices converted to PLY and source CAD triangulation converted to STL. See [provenance](example/source.json).
- Data license: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See [example data attribution and scope](example/README.md).

## License
Reverse Lab's original application code and associated software documentation are released under the [MIT License](LICENSE), SPDX: MIT. This license applies only to original Reverse Lab software in this directory (and the identical deployed mirror), not to third-party demo files, brand assets, trademarks, private research materials, or other projects in the repository. The third-party demo datasets retain CC BY 4.0 attribution and license conditions. No trademark license is granted.

## Limitations
Visibility at a point is not area coverage; nearby measurements can be on a different face. Closest-point distances do not certify measurement uncertainty, signed surface error, CAD design intent or competence. Demo poses are estimated; no independent metrological validation was performed. STEP import is limited to the supported single-solid analytic subset described above.

## Separate STL contest criteria (v0.14)

Choose **Пример · две STL** or add explicit `surface_forward_*` / `surface_reverse_*` metrics. Forward is submission → reference; reverse is reference → submission. RMS, P95, sampled maximum and percentage within the fixed threshold are independent. Rules bind the exact reference STL SHA-256, units, method `bidirectional-surface-sampling-v1` and 4096 samples per direction; the within rule also binds its tolerance in millimetres. An old point-cloud rubric is never silently converted. Missing or incompatible evidence is UNKNOWN, not zero. Critical rules remain separate from total points. The existing numerical threshold convention is inclusive, diagnostic only; no continuous Hausdorff bound, physical visibility or formal metrological conformity is inferred. The included sample rubric is illustrative, not an official competition scheme. Freeze before participant analysis and export an assignment package if needed.

A tiny edge-connected 0.5 mm² tab on a 10,000 mm² open panel is the explicit adversarial fixture: 4,096 area-stratified samples can miss a 1 mm tab entirely. Reordering identical STL facets can change which points are sampled. Both cases are tested in `test-small-feature.mjs`. A 100% sampled score is not continuous or critical-region conformance; the report retains `critical_region_evidence: NOT_EVALUATED`, `final_conformity: UNKNOWN` and requires separate expert review.
