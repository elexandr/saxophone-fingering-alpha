// Saxophone Fingering Assistant - Full Range Version
// Использует полный диапазон C2 - F#6 из JSON файла

// Геометрия стана: те же числа, что в loadPositionsFromJSON и drawFullStaff
const STAFF_LINE_SPACING = 20;
// Верхняя линейка стана: при ней нота C4 попадает на первую добавочную снизу,
// A4 - во вторую полость, A5 - на первую добавочную сверху
const STAFF_MAIN_TOP = 90;
const STAFF_MAIN_BOTTOM = STAFF_MAIN_TOP + 4 * STAFF_LINE_SPACING; // 170
const STAFF_MIDDLE_LINE_Y = STAFF_MAIN_TOP + 2 * STAFF_LINE_SPACING; // 130
const STAFF_UPPER_LEDGER_COUNT = 4;
const STAFF_LOWER_LEDGER_COUNT = 4; // до C3: ниже приложение не работает
const STAFF_TOP_LEDGER = STAFF_MAIN_TOP - STAFF_UPPER_LEDGER_COUNT * STAFF_LINE_SPACING; // 10
const STAFF_BOTTOM_LEDGER = STAFF_MAIN_BOTTOM + STAFF_LOWER_LEDGER_COUNT * STAFF_LINE_SPACING; // 330
// Место под скрипичный ключ и знаки при ключе. Сама ширина зависит от
// числа знаков, поэтому это не const: её пересчитывает updateClefZone
// Кегль ключа: раньше был 116px и наезжал на диезы
const STAFF_CLEF_SIZE = 96;
// Где заканчивается сам ключ (его чернила) - с этого места идут знаки
const STAFF_CLEF_INK_RIGHT = 58;
// Шаг между знаками при ключе
const STAFF_KEY_STEP = 10;
// Отступ от последнего знака до первой ноты
const STAFF_KEY_GAP = 6;
let STAFF_CLEF_WIDTH = 60; // пересчитывается под текущую тональность
// Знак ноты рисуется в рамке 60px по центру ноты, то есть на 30px в каждую сторону
const GLYPH_HALF_WIDTH = 30;
// Высота ряда аппликатур при полном масштабе: карточка и панель вариантов
const FINGERING_ROW_HEIGHT = 230;
// Ниже этого предела строку не уменьшаем: аппликатуру уже не разобрать
const MIN_SYSTEM_SCALE = 0.6;
const HISTORY_LIMIT = 50;
// Длительности от самой длинной к самой короткой. По этой лесенке ходят
// Alt+вверх и Alt+вниз. Точки в неё не входят: их ставят отдельно, кнопками
// в окошке длительности
const DURATION_LADDER = [1, 2, 4, 8, 16];
// Масштаб всего стана на бумаге: две трети экранного
const PRINT_SYSTEM_SCALE = 0.67;
// Ширина карточки аппликатуры на бумаге (до общего масштаба): так на
// строку А4 встаёт 4-5 тактов, а карточки остаются читаемыми
const PRINT_IMAGE_SIZE = 48;
// Сколько места оставляем над станом на высокие ноты и штили
const PRINT_STAFF_MAX_TOP = 20;
// Сколько места под станом на бумаге: три линейки до ряда аппликатур
// (на экране там же лежат подписи нот и запас под прокрутку)
const PRINT_STAFF_BOTTOM_GAP = 50; // 2,5 линейки: три на экране, на бумаге плотнее

// Отступ от верха области, когда показываем звучащую строку
const PLAYBACK_SCROLL_MARGIN = 8;
// Пауза между кругами при игре по кругу: за неё стан успевает подняться
// на первую строку, и видно первые аппликатуры
const LOOP_PAUSE_SECONDS = 2;
// Части адреса для связи, записанные задом наперёд и по отдельности.
// Готового адреса нет ни в разметке, ни здесь: он собирается только тогда,
// когда посетитель сам нажмёт «показать адрес». Это не защита, а помеха
// простым сборщикам адресов, которые читают исходный код страницы.
const CONTACT_PARTS = ['moc', 'liamg', 'idabis'];
const DEFAULT_TIME_SIGNATURE = '4/4';

// Версия страницы видна в подвале. По ней отличаем альфу от рабочей версии:
// оба сайта живут на одном домене, и localStorage у них общий. Без приставки
// альфа при загрузке подхватывала мелодию рабочей версии и затирала её своим
// автосохранением
const APP_VERSION = (function () {
    if (typeof document === 'undefined') return '';
    const node = document.querySelector('.app-version');
    return node ? String(node.textContent || '').trim() : '';
})();

// Альфа-версия помечена суффиксом вида -a12: у неё отдельный ключ
const STORAGE_PREFIX = /-a\d+/i.test(APP_VERSION) ? 'alpha-' : '';
const STORAGE_KEY = STORAGE_PREFIX + 'saxophone-fullrange-data';

// Короткий доступ к переводам: строки интерфейса живут в i18n.js
function t(key, params) {
    return I18n.t(key, params);
}

class FullRangeStaffManager {
    constructor(containerId) {
        this.container = document.getElementById(containerId);
        this.notes = [];
        this.selectedNoteId = null;
        // История для отката: снимки мелодии в том же виде, что и при сохранении
        this.history = [];
        this.redoHistory = [];
        this.restoring = false;
        // Множественное выделение: набор выбранных нот и якорь диапазона.
        // selectedNoteId остаётся активной нотой - на неё смотрит прочая логика
        this.clipboard = null; // буфер обмена для копирования нот
        this.notationTimer = null; // отложенная отрисовка лиг и триолей
        this.suspendHistory = false; // на время массовых вставок история не пишется
        this.keyFifths = 0; // тональность: сколько знаков при ключе
        this.accompaniment = []; // ноты сопровождения: играются, но не показываются
        this.accompanimentSettings = {}; // громкость и отключение по дорожкам
        this.mainVolume = 1;             // громкость основной линии
        this.mainMuted = false;          // кнопка отключения основной линии
        this.accompanimentMuted = false; // кнопка отключения всего сопровождения
        // Аудио-аккомпанемент: файл целиком вместо партий из MIDI/MusicXML
        this.audioTrackBuffer = null;
        this.audioTrackName = '';
        this.audioTrackUrl = null;
        // Сдвиги и скорость аудиодорожки: читаем из браузера
        this.loadAudioSettings();
        this.accompanimentVolume = 1;    // общая громкость сопровождения
        this.accompanimentShift = 0;     // сдвиг только сопровождения, полутонов
        // Сопровождение по умолчанию идёт за звуком инструмента: открыли
        // файл с альтом - тот же сдвиг получает и сопровождение. Своё
        // значение в поле отключает связь
        this.accompanimentShiftLinked = true;
        // Транспозиция партии в открытом файле: 0 - написано как звучит,
        // -9 - партия альта, -14 - тенора. От неё зависит сдвиг сопровождения
        this.fileTranspose = 0;
        // Размеры, которые встретились в открытом MIDI-файле: если их
        // несколько, над станом видно, что размер меняется по ходу пьесы
        this.fileMeters = [];
        this.allTransposeShift = 0;      // на сколько сдвинули все ноты кнопками «Все вверх/вниз»
        this.selectedIds = [];
        this.selectionAnchorId = null;
        // Планшет: долгое нажатие ставит якорь, второе касание задаёт конец
        this.longPressTimer = null;
        this.rangeMode = false;
        this.selectedBarLineId = null;
        this.showNoteNames = true;
        this.showFingerings = true; // Показывать ряды аппликатур под станом
        this.imageSize = 80; // Ширина 80px, высота 200px
        this.displayMode = 'sharps'; // 'sharps' или 'flats'
        // Дублировать знаки при ключе: включено - диезы и бемоли показываем
        // у каждой ноты, выключено - только там, где знак нужен по правилам
        this.duplicateAccidentals = true;
        this.tempo = 80; // Темп воспроизведения, ударов в минуту
        this.loopPlayback = false;
        this.loopRepeats = 20; // сколько раз играть по кругу
        this.loopCount = 0;    // сколько кругов уже сыграно в этом проигрывании
        this.loopCounterVisible = false; // счётчик кругов виден всё проигрывание
        this.countInRunning = false;     // отсчёт уже идёт, второй запуск не нужен
        this.fragmentStartId = null;     // первая нота разучиваемого фрагмента
        this.fragmentEndId = null;       // последняя нота фрагмента
        // Метроном и отсчёт перед началом
        // Сдвиг звука приложения: насколько звук отличается от нот на стане.
        // Ноль - нота звучит как записана, сдвиги идут уже от загруженного
        this.appSoundShift = 0;
        // Сдвиг звука инструмента: насколько саксофон звучит выше или ниже аппликатуры
        this.saxShift = 0;
        // Перенос строк на бумаге: 'measures' - только по границам тактов,
        // 'notes' - по нотам, тогда такт может начаться на одной строке,
        // а кончиться на следующей. Выбор помнится между запусками
        this.printWrap = this.savedPrintWrap();
        // Масштаб печати в процентах: 100 - тот вид, что подобран для А4
        this.printScale = this.savedPrintScale();
        // Показывать звучащие ноты: включено - подписи звучащих нот,
        // выключено - написанные (истина тут у пианино)
        this.soundingNames = false;
        // Черта у форшлагов: как в файле (slash), всегда или никогда.
        // В конвертированных файлах slash="yes" стоит у всех форшлагов,
        // а в печатных нотах многие из них идут без черты
        this.graceSlashMode = 'file';
        // Панель свёрнута в узкую полоску с тремя кнопками
        this.sidebarCollapsed = false;
        // Свёрнутые разделы панели: {panel.save: true, ...}
        this.sectionsCollapsed = {};
        this.metronome = true; // по умолчанию щелчки включены
        this.metronomeVolume = 0.6;
        this.countIn = true; // отсчёт перед началом включён по умолчанию
        this.timeSignature = DEFAULT_TIME_SIGNATURE; // Размер такта
        this.barLineMode = 'auto'; // 'auto' - черты по размеру, 'manual' - вручную
        this.notationMarks = []; // Элементы тактовых черт и знаков репризы
        this.measureCount = 0;
        this.staffContainers = []; // Станы по строкам
        this.fingeringContainers = []; // Ряды аппликатур по строкам
        this.resizeTimer = null;
        this.melodyPlayer = null;
        this.imageCache = null;
        this.autosaveTimer = null;
        this.loading = false;
        
        // Загружаем позиции из JSON (упрощенная версия)
        this.positions = this.loadPositionsFromJSON();
        
        this.init();
    }
    
    // Загрузка позиций из JSON (упрощенная версия)
    loadPositionsFromJSON() {
        // Создаем упрощенную версию данных на основе JSON
        // Всего 27 позиций от C2 до A5
        const positions = [];
        
        // Базовые координаты Y для нотного стана
        // 4 дополнительные линии снизу, 5 основных, 4 дополнительные сверху
        // В музыке: повышение идет снизу вверх, поэтому C2 (низ) должна быть внизу
        // Базовая высота фиксирована: положение нот на стане не должно зависеть
        // от того, сколько добавочных линеек нарисовано
        const baseY = 340;
        const lineSpacing = STAFF_LINE_SPACING;
        const verticalOffset = 0; // Сдвиг вверх убран: сверху нужно место под окошки длительности
        const noteOffset = lineSpacing; // Сдвиг нот ниже линеек на расстояние одного промежутка
        
        // Создаем позиции на основе данных из JSON
        // position_id от 1 до 27
        for (let i = 1; i <= 32; i++) {
            // Вычисляем Y координату на основе position_id
            // В JSON: y_half_steps от -1 до 25
            // C2 (position_id 1) должна быть внизу, A5 (position_id 27) вверху
            const yHalfSteps = i - 2; // position_id 1 -> y_half_steps -1
            const y = baseY - (yHalfSteps * (lineSpacing / 2)) - verticalOffset - noteOffset; // Обратный знак! и сдвиг вверх - сдвиг нот выше (в другую сторону)
        
            // Определяем имя ноты на основе position_id
            const noteInfo = this.getNoteInfoByPositionId(i);
            
            positions.push({
                id: i,
                name: noteInfo.name,
                displayName: noteInfo.displayName,
                y: y,
                description: noteInfo.description,
                fingering: noteInfo.fingering,
                hasFingering: noteInfo.hasFingering,
                variants: noteInfo.variants || 1
            });
        }
        
        return positions;
    }
    
    // Получение информации о ноте по position_id с учетом стратегии отображения
    getNoteInfoByPositionId(positionId) {
        // Базовое сопоставление position_id -> базовая нота и октава
        const baseNoteMap = {
            1: { baseNote: 'C', octave: 2 },
            2: { baseNote: 'D', octave: 2 },
            3: { baseNote: 'E', octave: 2 },
            4: { baseNote: 'F', octave: 2 },
            5: { baseNote: 'G', octave: 2 },
            6: { baseNote: 'A', octave: 2 },
            7: { baseNote: 'B', octave: 2 },
            8: { baseNote: 'C', octave: 3 },
            9: { baseNote: 'D', octave: 3 },
            10: { baseNote: 'E', octave: 3 },
            11: { baseNote: 'F', octave: 3 },
            12: { baseNote: 'G', octave: 3 },
            13: { baseNote: 'A', octave: 3 },
            14: { baseNote: 'B', octave: 3 },
            15: { baseNote: 'C', octave: 4 },
            16: { baseNote: 'D', octave: 4 },
            17: { baseNote: 'E', octave: 4 },
            18: { baseNote: 'F', octave: 4 },
            19: { baseNote: 'G', octave: 4 },
            20: { baseNote: 'A', octave: 4 },
            21: { baseNote: 'B', octave: 4 },
            22: { baseNote: 'C', octave: 5 },
            23: { baseNote: 'D', octave: 5 },
            24: { baseNote: 'E', octave: 5 },
            25: { baseNote: 'F', octave: 5 },
            26: { baseNote: 'G', octave: 5 },
            27: { baseNote: 'A', octave: 5 },
            28: { baseNote: 'B', octave: 5 },
            29: { baseNote: 'C', octave: 6 },
            30: { baseNote: 'D', octave: 6 },
            31: { baseNote: 'E', octave: 6 },
            32: { baseNote: 'F', octave: 6 }
        };
        
        const baseInfo = baseNoteMap[positionId] || { baseNote: '?', octave: 0 };
        
        // По умолчанию используем натуральную ноту
        const name = `${baseInfo.baseNote}${baseInfo.octave}`;
        const displayName = name;
        
        // Определяем аппликатуру на основе данных из JSON
        // Исправляем названия файлов согласно JSON
        const fingeringMap = {
            1: { fingering: null, hasFingering: false, variants: 1 },
            2: { fingering: null, hasFingering: false, variants: 1 },
            3: { fingering: null, hasFingering: false, variants: 1 },
            4: { fingering: null, hasFingering: false, variants: 1 },
            5: { fingering: null, hasFingering: false, variants: 1 },
            6: { fingering: null, hasFingering: false, variants: 1 },
            7: { fingering: null, hasFingering: false, variants: 1 },
            8: { fingering: null, hasFingering: false, variants: 1 },
            9: { fingering: null, hasFingering: false, variants: 1 },
            10: { fingering: null, hasFingering: false, variants: 1 },
            11: { fingering: null, hasFingering: false, variants: 1 },
            12: { fingering: null, hasFingering: false, variants: 1 },
            13: { fingering: '057_A3_v1.jpg', hasFingering: true, variants: 1 },
            14: { fingering: '059_B3_v1.jpg', hasFingering: true, variants: 1 },
            15: { fingering: '060_C4_v1.jpg', hasFingering: true, variants: 1 },
            16: { fingering: '062_D4_v1.jpg', hasFingering: true, variants: 1 },
            17: { fingering: '064_E4_v1.jpg', hasFingering: true, variants: 1 },
            18: { fingering: '065_F4_v1.jpg', hasFingering: true, variants: 1 },
            19: { fingering: '067_G4_v1.jpg', hasFingering: true, variants: 1 },
            20: { fingering: '069_A4_v1.jpg', hasFingering: true, variants: 1 },
            21: { fingering: '071_B4_v1.jpg', hasFingering: true, variants: 1 },
            22: { fingering: '072_C5_v1.jpg', hasFingering: true, variants: 2 },
            23: { fingering: '074_D5_v1.jpg', hasFingering: true, variants: 1 },
            24: { fingering: '076_E5_v1.jpg', hasFingering: true, variants: 1 },
            25: { fingering: '077_F5_v1.jpg', hasFingering: true, variants: 1 },
            26: { fingering: '079_G5_v1.jpg', hasFingering: true, variants: 1 },
            27: { fingering: '081_A5_v1.jpg', hasFingering: true, variants: 1 },
            28: { fingering: '083_B5_v1.jpg', hasFingering: true, variants: 1 },
            29: { fingering: '084_C6_v1.jpg', hasFingering: true, variants: 2 },
            30: { fingering: '086_D6_v1.jpg', hasFingering: true, variants: 1 },
            31: { fingering: '088_E6_v1.jpg', hasFingering: true, variants: 2 },
            32: { fingering: '089_F6_v1.jpg', hasFingering: true, variants: 2 }
        };
        
        const fingeringInfo = fingeringMap[positionId] || { fingering: null, hasFingering: false, variants: 1 };
        
        return {
            name: name,
            displayName: displayName,
            description: `${name} (позиция ${positionId})`,
            fingering: fingeringInfo.fingering,
            hasFingering: fingeringInfo.hasFingering,
            variants: fingeringInfo.variants,
            baseNote: baseInfo.baseNote,
            octave: baseInfo.octave
        };
    }
    
    init() {
        // Язык ставим до первой отрисовки, чтобы все подписи были на нём
        I18n.setLang(I18n.detectLang(), false);

        // Свёрнутость панели знаем до первой раскладки: от неё зависит
        // ширина стана и число строк
        this.loadSidebarCollapsed();
        this.applySidebarCollapsed(this.sidebarCollapsed, true);

        // Свёрнутые разделы и клики по их заголовкам
        this.loadSectionsCollapsed();
        this.bindSectionToggles();
        this.renderSectionsCollapsed();

        this.syncSystems(1);
        this.updateNoteCount();
        this.updateAllFingerings();
        this.setFingeringsVisible(this.showFingerings, true);
        this.initImageCache();
        this.melodyPlayer = Playback.createPlayer();
        document.addEventListener('click', () => this.closeDurationMenus());
        
        // При изменении ширины окна строки пересобираются
        window.addEventListener('resize', () => {
            clearTimeout(this.resizeTimer);
            this.resizeTimer = setTimeout(() => this.relayout(), 150);
        });
        
        const signatureSelect = document.getElementById('time-signature');
        if (signatureSelect) signatureSelect.value = this.timeSignature;
        
        const fingeringsCheckbox = document.getElementById('show-fingerings');
        if (fingeringsCheckbox) {
            fingeringsCheckbox.checked = this.showFingerings;
            fingeringsCheckbox.addEventListener('change', (e) => {
                this.setFingeringsVisible(e.target.checked);
            });
        }

        const duplicateCheckbox = document.getElementById('duplicate-accidentals-toggle');
        if (duplicateCheckbox) duplicateCheckbox.checked = this.duplicateAccidentals;
        
        const loopCheckbox = document.getElementById('loop-playback');
        if (loopCheckbox) {
            loopCheckbox.checked = this.loopPlayback;
            loopCheckbox.addEventListener('change', (e) => {
                this.setLoopPlayback(e.target.checked);
            });
        }

        // Сколько раз играть по кругу: поле активно только при включённом круге
        const loopCountField = document.getElementById('loop-count');
        if (loopCountField) {
            loopCountField.value = String(this.loopRepeats);
            loopCountField.disabled = !this.loopPlayback;
            loopCountField.addEventListener('change', (e) => {
                staffManager.setLoopRepeats(e.target.value);
                staffManager.updateLoopCounter();
                staffManager.scheduleAutosave();
            });
        }

        // Громкость метронома: включение и выключение - кнопка в блоке громкости
document.getElementById('metronome-volume').addEventListener('input', (e) => {
        
    staffManager.metronomeVolume = parseInt(e.target.value, 10) / 100;
        
    staffManager.melodyPlayer.setMetronomeVolume(staffManager.metronomeVolume);
        
});

        
document.getElementById('count-in-on').addEventListener('change', (e) => {
        
    staffManager.countIn = e.target.checked;
        
    staffManager.scheduleAutosave();
        
});

        // Кнопки отключения в блоке громкости действуют сразу, в том числе во
        // время игры: они меняют громкость готовых узлов, а не перепланируют ноты
        const mainMute = document.getElementById('main-mute');
        if (mainMute) mainMute.onclick = () => staffManager.toggleSound('main');

        const accompanimentMute = document.getElementById('accompaniment-mute');
        if (accompanimentMute) accompanimentMute.onclick = () => staffManager.toggleSound('accompaniment');

        const metronomeMute = document.getElementById('metronome-mute');
        if (metronomeMute) metronomeMute.onclick = () => staffManager.toggleSound('metronome');

        // Блок громкости помнит, открыт он или закрыт
        const volumePanel = document.getElementById('accompaniment-panel');
        if (volumePanel) {
            volumePanel.addEventListener('toggle', () => {
                staffManager.volumePanelOpen = volumePanel.open;
                staffManager.scheduleAutosave();
            });
        }

        // Здесь ещё рано обращаться к staffManager: его создают после
        // конструктора, поэтому работаем через this
        this.applySoundButtons();

        this.bindLanguageSwitch();
        this.bindModal('about-modal', 'btn-about');
        this.bindModal('help-modal', 'btn-help');
        this.initConsent();
        this.updateLanguageButtons();
        this.updateBarLineButtons();
        this.updateNotationButtons();
        this.updateFragmentButtons();

        // При выделении двух и более нот окошко длительности на ноте убираем:
        // длительность меняют кнопки в панели, а точки остаются точечной правкой
        const multiSelected = this.selectedIds.length > 1;
        document.body.classList.toggle('many-selected', multiSelected);
        if (multiSelected) this.closeDurationMenus();
        this.updateMeasureInfo();
        this.updateStatus(t('status.ready'));
    }
    
    // === Язык, окно «О проекте», предупреждение о настройках ===
    
    bindLanguageSwitch() {
        document.querySelectorAll('.lang-btn').forEach(button => {
            button.addEventListener('click', () => this.applyLanguage(button.dataset.lang));
        });
    }
    
    updateLanguageButtons() {
        const current = I18n.getLang();
        document.querySelectorAll('.lang-btn').forEach(button => {
            button.classList.toggle('active', button.dataset.lang === current);
        });
    }
    
    applyLanguage(lang, persist = true) {
        I18n.setLang(lang, persist);
        this.refreshTexts();
        this.updateLanguageButtons();

        // Пример «что играет приложение и что звучит у инструмента» строится
        // кодом: без этого он оставался на прежнем языке после переключения
        if (typeof this.updateInstrumentExample === 'function') {
            this.updateInstrumentExample();
        }
    }
    
    // Перевыводит всё, что формируется кодом: подписи знаков, окошки, строки
    refreshTexts() {
        this.closeDurationMenus();
        
        this.staffContainers.forEach(staff => {
            staff.title = t('staff.staffTitle');
            const clef = staff.querySelector('.staff-clef');
            if (clef) clef.title = t('staff.clef');
        });
        
        this.notes.forEach(element => {
            const label = element.element ? element.element.querySelector('.note-label') : null;
            if (label) label.textContent = this.displayNoteName(element.noteName);
            this.refreshElement(element);
        });
        
        const selected = this.notes.find(n => n.id === this.selectedNoteId);
        if (selected) this.updateSelectionInfo(selected);
        else document.getElementById('selected-note').textContent = t('app.none');
        
        this.relayout();
        this.updateBarLineButtons();
        this.updateNotationButtons();

        // При выделении двух и более нот окошко длительности на ноте убираем:
        // длительность меняют кнопки в панели, а точки остаются точечной правкой
        const multiSelected = this.selectedIds.length > 1;
        document.body.classList.toggle('many-selected', multiSelected);
        if (multiSelected) this.closeDurationMenus();
        this.updateCacheStatus();
    }
    
    // Обновляет подписи о выделенном элементе в шапке
    updateSelectionInfo(element) {
        document.getElementById('selected-note').textContent = element.isRest ? t('rest.word') : element.displayName;
        document.getElementById('selected-note-info').textContent = element.isRest
            ? t(element.dotted ? 'rest.infoDotted' : 'rest.info', { name: this.durationLabel(element.duration) })
            : t('note.info', { name: element.displayName, position: element.positionId });
    }
    
    bindModal(modalId, buttonId) {
        const modal = document.getElementById(modalId);
        const openButton = document.getElementById(buttonId);
        if (!modal || !openButton) return;
        
        const close = () => { modal.hidden = true; };
        
        openButton.addEventListener('click', () => { modal.hidden = false; });
        modal.querySelectorAll('[data-close-modal]').forEach(node => {
            node.addEventListener('click', close);
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !modal.hidden) close();
        });
        
        this.bindContactReveal();
    }
    
    // Адрес для связи собирается из частей в обратном порядке:
    // имя и почтовый сервис соединяются собачкой, домен - точкой
    contactAddress() {
        const parts = CONTACT_PARTS
            .map(part => part.split('').reverse().join(''))
            .reverse();
        
        return parts[0] + '@' + parts.slice(1).join('.');
    }
    
    // Пока адрес не попросили, в разметке нет ни его, ни ссылки mailto
    bindContactReveal() {
        const button = document.getElementById('about-contact-show');
        if (!button || button.dataset.ready === '1') return;
        
        button.dataset.ready = '1';
        button.addEventListener('click', () => {
            const address = this.contactAddress();
            
            const link = document.createElement('a');
            link.className = 'about-contact-link';
            link.href = 'mailto:' + address;
            link.textContent = address;
            
            button.replaceWith(link);
        });
    }
    
    initConsent() {
        const banner = document.getElementById('consent');
        const okButton = document.getElementById('consent-ok');
        if (!banner || !okButton) return;
        
        if (!I18n.consentGiven()) banner.hidden = false;
        
        okButton.addEventListener('click', () => {
            I18n.giveConsent();
            banner.hidden = true;
        });
    }
    
    // Показ рядов аппликатур под станом
    setFingeringsVisible(show, silent = false) {        this.showFingerings = show !== false;
        
        if (this.container) {
            this.container.classList.toggle('hide-fingerings', !this.showFingerings);
        }
        
        const checkbox = document.getElementById('show-fingerings');
        if (checkbox && checkbox.checked !== this.showFingerings) {
            checkbox.checked = this.showFingerings;
        }
        
        if (!silent) this.scheduleAutosave();
    }
    
    // Зацикливание воспроизведения
    setLoopPlayback(loop, silent = false) {
        this.loopPlayback = !!loop;
        
        const checkbox = document.getElementById('loop-playback');
        if (checkbox && checkbox.checked !== this.loopPlayback) {
            checkbox.checked = this.loopPlayback;
        }

        // Сколько раз играть по кругу: поле нужно только при включённом круге.
        // Галочку можно поставить и во время игры - тогда счётчик появляется
        // сразу, и следующий круг пойдёт по счёту
        const countField = document.getElementById('loop-count');
        if (countField) countField.disabled = !this.loopPlayback;
        this.updateLoopCounter();
        
        if (!silent) this.scheduleAutosave();
    }

    // Сколько раз играть по кругу. По умолчанию 20, выбранное запоминается
    setLoopRepeats(value) {
        const parsed = parseInt(value, 10);
        // Пустое поле или мусор - возвращаемся к 20, число зажимаем в 1..999
        const repeats = Number.isFinite(parsed) ? Math.min(999, Math.max(1, parsed)) : 20;
        this.loopRepeats = repeats;

        const field = document.getElementById('loop-count');
        if (field && parseInt(field.value, 10) !== repeats) field.value = repeats;

        return repeats;
    }

    // Включение метронома одним вызовом: кнопка, проверки, восстановление
    // настроек. Во время игры щелчки начинаются с текущей доли
    setMetronome(enabled) {
        this.metronome = !!enabled;
        if (this.melodyPlayer) this.melodyPlayer.setMetronomeLive(this.metronome);
        this.applySoundButtons();
        return this.metronome;
    }

    // Кнопки отключения в блоке громкости: основная линия, всё сопровождение
    // и метроном. Работают сразу, в том числе во время игры
    toggleSound(kind) {
        if (kind === 'main') {
            this.mainMuted = !this.mainMuted;
            if (this.melodyPlayer) this.melodyPlayer.setMainMuted(this.mainMuted);
        } else if (kind === 'accompaniment') {
            this.accompanimentMuted = !this.accompanimentMuted;
            if (this.melodyPlayer) this.melodyPlayer.setAccompanimentMuted(this.accompanimentMuted);
        } else if (kind === 'metronome') {
            // Включили во время игры - метроном начинает отсчитывать с текущей
            // доли, а не только со следующего запуска
            this.setMetronome(!this.metronome);
        }

        this.applySoundButtons();
        this.scheduleAutosave();
    }

    // Вид кнопок: значок и подсказка показывают, звучит линия или выключена
    applySoundButtons() {
        const paint = (id, muted) => {
            const button = document.getElementById(id);
            if (!button) return;
            button.setAttribute('aria-pressed', muted ? 'true' : 'false');
            button.classList.toggle('muted', !!muted);
            const icon = button.querySelector('i');
            if (icon) icon.className = muted ? 'fas fa-volume-xmark' : 'fas fa-volume-high';
            button.title = muted ? t('setting.unmute.hint') : t('setting.mute.hint');
        };

        paint('main-mute', this.mainMuted);
        paint('accompaniment-mute', this.accompanimentMuted);
        // Метроном по умолчанию выключен, поэтому кнопка показывает выключенный вид
        paint('metronome-mute', !this.metronome);
    }

    // Состояние кнопок из сохранения: громкость и отключения
    applyVolumeState(settings) {
        if (settings.mainMuted !== undefined) this.mainMuted = !!settings.mainMuted;
        if (settings.accompanimentMuted !== undefined) this.accompanimentMuted = !!settings.accompanimentMuted;
        if (this.melodyPlayer) {
            this.melodyPlayer.setMainMuted(this.mainMuted);
            this.melodyPlayer.setAccompanimentMuted(this.accompanimentMuted);
            this.melodyPlayer.setMetronomeLive(this.metronome);
        }
        this.applySoundButtons();
    }

    // === Фрагмент для разучивания ===
    // Отмечаются две ноты: первая и последняя. Играется только этот участок,
    // а «по кругу» повторяет его так же, как повторяло бы всю мелодию.
    // Храним идентификаторы нот: правка мелодии вокруг фрагмент не сдвигает

    hasFragment() {
        return !!(this.fragmentStartId && this.fragmentEndId);
    }

    // Номера отмеченных нот в мелодии: нужны для сохранения
    fragmentIndices() {
        if (!this.hasFragment()) return null;
        const start = this.notes.findIndex(note => note.id === this.fragmentStartId);
        const end = this.notes.findIndex(note => note.id === this.fragmentEndId);
        if (start < 0 || end < 0) return null;
        return { start: Math.min(start, end), end: Math.max(start, end) };
    }

    // Границы фрагмента в порядке воспроизведения: от первой отмеченной ноты
    // до последней. При репризе элемент встречается дважды, поэтому конец
    // ищем после начала
    fragmentBounds(sequence) {
        if (!this.hasFragment()) return null;

        const startNote = this.notes.find(note => note.id === this.fragmentStartId);
        const endNote = this.notes.find(note => note.id === this.fragmentEndId);
        if (!startNote || !endNote) return null;

        const start = sequence.indexOf(startNote);
        if (start < 0) return null;

        for (let i = start; i < sequence.length; i++) {
            if (sequence[i] === endNote) return { start: start, end: i };
        }
        return null;
    }

    setFragmentStart(noteId) {
        const note = this.notes.find(item => item.id === (noteId || this.selectedNoteId));
        if (!note) {
            this.updateStatus(t('status.fragmentNeedNote'));
            return false;
        }

        // Начало оказалось после конца: границы меняются местами, чтобы
        // фрагмент остался нормальным - от ранней ноты до поздней
        const previousEndId = this.fragmentEndId;
        const noteIndex = this.notes.indexOf(note);
        const endIndex = this.notes.findIndex(item => item.id === previousEndId);

        if (previousEndId && endIndex >= 0 && noteIndex > endIndex) {
            this.fragmentStartId = previousEndId;
            this.fragmentEndId = note.id;
        } else {
            this.fragmentStartId = note.id;
        }

        this.afterFragmentChange();
        return true;
    }

    setFragmentEnd(noteId) {
        const note = this.notes.find(item => item.id === (noteId || this.selectedNoteId));
        if (!note) {
            this.updateStatus(t('status.fragmentNeedNote'));
            return false;
        }

        // Конец оказался раньше начала: границы меняются местами
        const previousStartId = this.fragmentStartId;
        const noteIndex = this.notes.indexOf(note);
        const startIndex = this.notes.findIndex(item => item.id === previousStartId);

        this.fragmentEndId = note.id;
        if (previousStartId && startIndex >= 0 && startIndex > noteIndex) {
            this.fragmentStartId = note.id;
            this.fragmentEndId = previousStartId;
        }

        this.afterFragmentChange();
        return true;
    }

    clearFragment(silent = false) {
        this.fragmentStartId = null;
        this.fragmentEndId = null;
        this.afterFragmentChange(silent);
    }

    afterFragmentChange(silent = false) {
        this.updateFragmentInfo();
        this.updateFragmentButtons();
        this.applyFragmentMarks();

        if (silent) return;

        const bounds = this.fragmentIndices();
        if (!bounds) {
            this.updateStatus(t('status.fragmentCleared'));
        } else {
            // Фрагмент нужен, чтобы играть его много раз, поэтому круг
            // включаем сразу: снять его можно обычной галочкой
            if (!this.loopPlayback) this.setLoopPlayback(true);
            this.updateStatus(t('status.fragmentSet', { from: bounds.start + 1, to: bounds.end + 1 }));
        }
        this.scheduleAutosave();
    }

    // Кнопки фрагмента: отмечать можно только выделенную ноту
    updateFragmentButtons() {
        const hasSelection = !!this.notes.find(note => note.id === this.selectedNoteId);

        const startButton = document.getElementById('btn-fragment-start');
        if (startButton) startButton.disabled = !hasSelection;

        const endButton = document.getElementById('btn-fragment-end');
        if (endButton) endButton.disabled = !hasSelection;

        const clearButton = document.getElementById('btn-fragment-clear');
        if (clearButton) clearButton.disabled = !this.hasFragment();
    }

    // Строка «Фрагмент: ноты 5–12 · 8» в панели
    updateFragmentInfo() {
        const info = document.getElementById('fragment-info');
        if (!info) return;

        // Отмеченные ноты могли удалить - тогда фрагмента больше нет
        if (this.hasFragment() && !this.fragmentIndices()) {
            this.fragmentStartId = null;
            this.fragmentEndId = null;
        }

        const bounds = this.fragmentIndices();
        if (!bounds) {
            info.hidden = true;
            info.textContent = '';
            return;
        }

        info.hidden = false;
        info.textContent = t('fragment.info', {
            from: bounds.start + 1,
            to: bounds.end + 1,
            count: bounds.end - bounds.start + 1
        });
    }

    // Метки на стане: видно, откуда и докуда повторяется фрагмент
    applyFragmentMarks() {
        document.querySelectorAll('.note-anchor.fragment-start, .note-anchor.fragment-end, .note-anchor.in-fragment')
            .forEach(node => node.classList.remove('fragment-start', 'fragment-end', 'in-fragment'));

        const bounds = this.fragmentIndices();
        if (!bounds) return;

        for (let i = bounds.start; i <= bounds.end; i++) {
            const note = this.notes[i];
            const node = note && document.getElementById(note.id);
            if (!node) continue;
            node.classList.add('in-fragment');
            if (i === bounds.start) node.classList.add('fragment-start');
            if (i === bounds.end) node.classList.add('fragment-end');
        }
    }

    // Счётчик повторов. Плашка живёт, пока включён круг: остановка её не
    // убирает и счёт не сбрасывает - сброс только кнопкой с крестиком-стрелкой
    updateLoopCounter() {
        const counter = document.getElementById('loop-counter');
        if (!counter) return;

        this.updateRailRepeats();

        // Без круга плашка не нужна
        if (!this.loopPlayback) {
            counter.hidden = true;
            counter.textContent = '';
            return;
        }

        const total = this.loopRepeats || 20;
        const done = Math.min(total, this.loopCount || 0);

        counter.hidden = false;
        counter.innerHTML = '';

        // Только числа: сколько сыграно из заданного
        const main = document.createElement('span');
        main.className = 'loop-counter-main';
        main.textContent = done + ' / ' + total;
        counter.removeAttribute('title');

        // Сброс счётчика: не мешает игре, просто начинает счёт заново
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.id = 'btn-loop-reset';
        reset.className = 'loop-counter-reset';
        reset.title = t('btn.loopReset.hint');
        reset.setAttribute('aria-label', t('btn.loopReset.hint'));
        // Символ шрифта системы: кнопка нужна и без интернета
        reset.textContent = '\u21BB';
        reset.addEventListener('click', (event) => {
            event.stopPropagation();
            this.resetLoopCounter();
        });

        counter.appendChild(main);
        counter.appendChild(reset);
    }

    // Сброс счётчика повторов: игра продолжается, счёт начинается с нуля
    resetLoopCounter() {
        this.loopCount = 0;
        // Идёт игра - показываем следующий повтор, стоим - «сыграно 0»
        this.loopCounterVisible = !!(this.melodyPlayer && this.melodyPlayer.playing);
        this.updateLoopCounter();
        this.updateStatus(t('status.loopReset'));
        return 0;
    }

    // Счётчик в свёрнутой полоске: сыграно / всего и кнопка сброса
    // Текущий темп в свёрнутой полоске: только показать. Менять темп -
    // в разделе «Воспроизведение», здесь для этого нет поля
    updateRailTempo() {
        const rail = document.getElementById('rail-tempo');
        if (!rail) return;

        const tempo = Math.min(240, Math.max(30, parseInt(this.tempo, 10) || 80));
        rail.textContent = String(tempo);
        rail.setAttribute('title', t('rail.tempo.hint'));
        return tempo;
    }

    updateRailRepeats() {
        const rail = document.getElementById('rail-repeats');
        const reset = document.getElementById('btn-rail-loop-reset');
        if (!rail) return;

        if (!this.loopPlayback) {
            rail.hidden = true;
            rail.textContent = '';
            if (reset) reset.hidden = true;
            return;
        }

        const total = this.loopRepeats || 20;
        const done = Math.min(total, this.loopCount || 0);
        rail.hidden = false;
        rail.textContent = done + '/' + total;
        if (reset) reset.hidden = false;
    }
    
    // === Строки стана ===
    
    // Строит одну строку: стан с линейками и маркерами плюс ряд аппликатур под ним
    buildSystem(index) {
        const system = document.createElement('div');
        system.className = 'system';
        
        const wrapper = document.createElement('div');
        wrapper.className = 'staff-wrapper';
        
        const staff = document.createElement('div');
        staff.className = 'staff';
        staff.title = t('staff.staffTitle');
        
        this.drawStaffLines(staff);
        this.drawClef(staff);
        this.drawPositionMarkers(staff);
        
        staff.addEventListener('click', (e) => {
            if (e.target === staff) {
                this.deselectNote();
            }
        });
        
        wrapper.appendChild(staff);
        system.appendChild(wrapper);
        
        const row = document.createElement('div');
        row.className = 'fingerings-row';
        row.style.paddingLeft = STAFF_CLEF_WIDTH + 'px'; // карточки выравниваются с нотами
        row.style.gap = '0px'; // между карточками не должно быть промежутков
        row.style.columnGap = '0px';
        system.appendChild(row);
        
        this.container.appendChild(system);
        this.staffContainers.push(staff);
        this.fingeringContainers.push(row);
    }
    
    // Приводит число строк к нужному. Пересобирает их только при изменении количества,
    // ноты при этом переносятся заново в раскладке.
    syncSystems(count) {
        if (this.staffContainers.length === count) return;
        
        this.container.innerHTML = '';
        this.staffContainers = [];
        this.fingeringContainers = [];
        
        for (let index = 0; index < count; index++) {
            this.buildSystem(index);
        }
        
        // Запас под последней строкой, высоту задаёт updateStaffTail
        this.staffTail = document.createElement('div');
        this.staffTail.className = 'staff-tail';
        this.container.appendChild(this.staffTail);
    }
    
    // Сколько места слева занимает ключ со знаками при ключе
    updateClefZone() {
        const count = Math.min(7, Math.abs(Number(this.keyFifths) || 0));
        // Прежние 72px оставляем как минимум: к ним привыкла вся раскладка.
        // Знаки при ключе могут потребовать больше места - тогда строка
        // начинается позже, и ноты не наезжают на ключ
        const needed = STAFF_CLEF_INK_RIGHT + count * STAFF_KEY_STEP + STAFF_KEY_GAP;
        STAFF_CLEF_WIDTH = Math.max(72, needed);
        return STAFF_CLEF_WIDTH;
    }

    // Ширина, доступная под одну строку
    staffWidth() {
        const width = this.container ? this.container.clientWidth : 0;
        // Контейнер не масштабируется, а строка внутри него - да: при zoom
        // собственные пиксели строки крупнее экранных во столько же раз.
        // Раскладке нужна именно ширина строки в её пикселях, иначе ноты
        // займут лишь часть стана и справа останутся пустые линейки.
        const usable = width / (this.systemScaleValue || 1);
        return usable > 120 ? usable : 900;
    }
    
    // Сколько высоты остаётся под строку: окно минус шапка, панель и подвал
    viewportFreeHeight() {
        // На бумаге высоты хватает: уменьшать стан незачем, иначе
        // линейки в 2px превращаются в бледную паутинку
        if (this.printLayout) return 100000;

        let chrome = 0;
        ['.app-header', '.staff-header', '.app-footer'].forEach(selector => {
            const node = document.querySelector(selector);
            if (node && !node.hidden) chrome += node.getBoundingClientRect().height;
        });
        return window.innerHeight - chrome - 24;
    }
    
    // Масштаб строки. На низком экране строка со станом и аппликатурами
    // не помещается целиком, а учиться по обрезанной картинке нельзя.
    // Уменьшаем строку целиком: zoom, в отличие от transform, меняет и
    // раскладку, поэтому ширина задаётся обратной долей - и строка
    // по-прежнему занимает всю ширину экрана, просто мельче.
    systemScale() {
        // На бумаге стан мельче экранного на треть, а выбранный
        // в окне печати масштаб растягивает или сжимает его от этого вида
        if (this.printLayout) return PRINT_SYSTEM_SCALE * this.printScale;

        const metrics = this.systemMetrics();
        const required = metrics.height + FINGERING_ROW_HEIGHT + 34;
        const available = this.viewportFreeHeight();
        
        if (available <= 0 || required <= available) return 1;
        
        const scale = available / required;
        return Math.max(MIN_SYSTEM_SCALE, Math.round(scale * 100) / 100);
    }
    
    // Применяем масштаб к строкам. Ширину не трогаем: zoom сам меняет систему
    // координат строки, поэтому width: 100% даёт ровно ширину экрана, а
    // собственные пиксели строки становятся крупнее - в них влезает больше нот.
    // Если задать ширину обратной долей, строка вылезет за экран вправо.
    applySystemScale() {
        const scale = this.systemScaleValue || 1;
        
        this.staffContainers.forEach(staff => {
            const system = staff.closest('.system');
            if (!system) return;
            
            system.style.zoom = scale === 1 ? '' : String(scale);
        });
    }
    
    // Сколько элементов влезает в одну строку (минус место под ключ)
    // Ширина под одной нотой: на бумаге карточки мельче, поэтому в
    // строку влезает не один такт, а три-четыре
    slotWidth() {
        const size = this.printLayout ? PRINT_IMAGE_SIZE : this.imageSize;
        return size + 2;
    }

    // Высота карточки аппликатуры: на экране 200 px, на бумаге мельче
    cardHeight() {
        if (!this.printLayout) return 200;
        return Math.round(200 * PRINT_IMAGE_SIZE / Math.max(1, this.imageSize));
    }

    elementsPerSystem() {
        const slot = this.slotWidth();
        
        // Знак ноты шире половины шага при узких картинках: он по центру ноты
        // и выступает на 30px вправо. Плюс 2px запаса на разделитель такта.
        // Без этого запаса внизу поля появляется горизонтальная прокрутка.
        const overhang = Math.max(0, GLYPH_HALF_WIDTH - slot / 2) + 2;
        const usable = this.staffWidth() - STAFF_CLEF_WIDTH - overhang;
        
        return Math.max(1, Math.floor(usable / slot));
    }
    
    // Элементы, сгруппированные по тактам
    measureGroups() {
        const marks = this.computeBarLines();
        const groups = [];
        let current = [];
        
        this.notes.forEach(element => {
            current.push(element);
            if (marks.has(element.id)) {
                groups.push(current);
                current = [];
            }
        });
        
        if (current.length) groups.push(current);
        return groups;
    }
    
    // Разбивка мелодии на строки. Граница строки - граница такта.
    // Такт, который не влезает в строку целиком, режется принудительно.
    // Разбивка по нотам: строка режется по счёту нот, поэтому такт может
    // начаться на одной строке, а кончиться на следующей
    computeSystemsByNotes() {
        const perSystem = this.elementsPerSystem();
        const systems = [];

        for (let index = 0; index < this.notes.length; index += perSystem) {
            systems.push(this.notes.slice(index, index + perSystem));
        }

        return systems.length ? systems : [[]];
    }

    computeSystems() {
        if (!this.notes.length) return [[]];

        // На бумаге перенос можно делать и внутри такта
        if (this.printLayout && this.printWrap === 'notes') {
            return this.computeSystemsByNotes();
        }
        
        const perSystem = this.elementsPerSystem();
        const systems = [];
        let current = [];
        
        const flush = () => {
            if (current.length) {
                systems.push(current);
                current = [];
            }
        };
        
        this.measureGroups().forEach(group => {
            let rest = group;
            
            while (rest.length > perSystem) {
                flush();
                systems.push(rest.slice(0, perSystem));
                rest = rest.slice(perSystem);
            }
            
            if (current.length && current.length + rest.length > perSystem) flush();
            current = current.concat(rest);
        });
        
        flush();
        return systems.length ? systems : [[]];
    }
    
    // Кэш картинок аппликатур. Под file:// браузер обычно запрещает странице
    // читать соседние файлы, поэтому кэш включается только там, где чтение разрешено.
    initImageCache() {
        if (typeof FingeringImageCache !== 'function') return;
        
        this.imageCache = new FingeringImageCache('fingerings_images/');
        
        // Готовность кэша держим в поле: по ней удобно дождаться наполнения
        this.cacheReady = this.imageCache.init()
            .then(() => this.imageCache.sync(this.collectFingeringFiles(), (done, total) => {
                this.updateCacheStatus(t('status.caching', { done: done, total: total }));
            }))
            .then(status => {
                this.updateCacheStatus();
                if (status && status.readable && status.stored > 0) {
                    this.updateAllFingerings();
                }
            })
            .catch(() => this.updateCacheStatus());
    }
    
    // Список всех файлов аппликатур, которые могут понадобиться
    collectFingeringFiles() {
        this.getNoteInfoByName('C4'); // Гарантируем построение карты нот
        const files = new Set();
        
        Object.keys(this._noteMap || {}).forEach(key => {
            const info = this._noteMap[key];
            if (!info.hasFingering || !info.fingering) return;
            const base = info.fingering.replace(/_v\d+\.jpg$/, '');
            const count = info.variants || 1;
            for (let variant = 1; variant <= count; variant++) {
                files.add(`${base}_v${variant}.jpg`);
            }
        });
        
        return Array.from(files);
    }
    
    updateCacheStatus(message) {
        const node = document.getElementById('cache-status');
        if (!node) return;
        
        if (message) {
            node.textContent = message;
            return;
        }
        
        const status = this.imageCache ? this.imageCache.status() : null;
        if (!status) {
            node.textContent = '';
            return;
        }
        
        if (status.readable && status.stored > 0) {
            node.textContent = t('status.cacheReady', { n: status.stored });
        } else {
            node.textContent = t('status.cacheFallback');
        }
    }
    
    // Путь к картинке: из кэша, если он доступен, иначе напрямую из папки
    imageUrl(fileName) {
        if (this.imageCache && this.imageCache.has(fileName)) {
            return this.imageCache.url(fileName);
        }
        return 'fingerings_images/' + encodeURIComponent(fileName);
    }
    
    accidentalOf(noteName) {
        if (!noteName) return '';
        const match = /^[A-G](#{1,3}|b{1,3})/.exec(String(noteName));
        return match ? match[1] : '';
    }

    // Показ знаков альтерации по правилам нотации: '' | '#' | 'b' | '##' | 'bb' | 'natural'
    // Ключ задаёт исходные знаки; случайный знак действует до конца такта
    // на ту же высоту (буква и октава). При включённом "дублировать" каждый
    // диез/бемоль показываем у ноты всегда, а бекар - когда он отменяет знак
    accidentalPlan() {
        const plan = new Map();
        const sharpOrder = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
        const flatOrder = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
        const keyAlter = (letter, fifths) => {
            const value = Number(fifths) || 0;
            if (value > 0) {
                const order = sharpOrder.indexOf(letter);
                if (order >= 0 && order < Math.min(7, value)) return 1;
            } else if (value < 0) {
                const order = flatOrder.indexOf(letter);
                if (order >= 0 && order < Math.min(7, -value)) return -1;
            }
            return 0;
        };
        // Черты тактов: конец такта сбрасывает действие случайных знаков
        const bars = this.computeBarLines();
        let key = Number(this.keyFifths) || 0;
        let state = {};
        this.notes.forEach(element => {
            if (typeof element.keyFifths === 'number') {
                key = element.keyFifths;
                state = {};
            }
            if (element.isRest) { plan.set(element.id, ''); return; }
            const match = /^([A-G])(#{1,3}|b{1,3})?(-?\d+)$/.exec(String(element.noteName || ''));
            if (!match) { plan.set(element.id, ''); return; }
            const letter = match[1];
            const sign = match[2] || '';
            const octave = match[3];
            const alter = sign ? (sign.charAt(0) === '#' ? sign.length : -sign.length) : 0;
            const pitch = letter + octave;
            const effective = Object.prototype.hasOwnProperty.call(state, pitch)
                ? state[pitch] : keyAlter(letter, key);
            let shown = '';
            if (alter !== effective) {
                shown = alter === 0 ? 'natural' : sign;
            } else if (alter !== 0 && this.duplicateAccidentals) {
                shown = sign;
            }
            plan.set(element.id, shown);
            state[pitch] = alter;
            if (bars.has(element.id)) state = {};
        });
        return plan;
    }

    // Пересчитать показ знаков и перерисовать изменившиеся
    refreshAccidentals() {
        const plan = this.accidentalPlan();
        let changed = 0;
        this.notes.forEach(element => {
            const shown = plan.has(element.id) ? plan.get(element.id) : '';
            if (element.shownAccidental === shown) return;
            element.shownAccidental = shown;
            if (element.element) {
                this.refreshElement(element);
                changed++;
            }
        });
        return changed;
    }

    // Дублировать знаки при ключе: включено - каждый диез/бемоль показываем
    // у ноты, выключено - только там, где знак нужен по правилам нотации.
    // Название ноты и звук при этом не меняются
    setDuplicateAccidentals(value, silent = false) {
        this.duplicateAccidentals = value !== false;
        const checkbox = document.getElementById('duplicate-accidentals-toggle');
        if (checkbox) checkbox.checked = this.duplicateAccidentals;
        this.refreshAccidentals();
        if (!silent) this.scheduleAutosave();
        return this.duplicateAccidentals;
    }
    
    // Линейки стана: 4 дополнительные сверху, 5 основных, 4 дополнительные снизу
    drawStaffLines(staff) {
        const verticalOffset = 0; // Стан не сдвигаем: сверху место под окошки длительности
        
        // Дополнительные линии сверху (A5 и выше)
        for (let i = 0; i < STAFF_UPPER_LEDGER_COUNT; i++) {
            const y = STAFF_MAIN_TOP - (i + 1) * STAFF_LINE_SPACING - verticalOffset;
            const line = document.createElement('div');
            line.className = 'staff-line';
            line.style.top = y + 'px';
            line.style.opacity = '0.5';
            staff.appendChild(line);
        }
        
        // Пять основных линий
        for (let i = 0; i < 5; i++) {
            const y = STAFF_MAIN_TOP + i * STAFF_LINE_SPACING - verticalOffset;
            const line = document.createElement('div');
            line.className = 'staff-line';
            line.style.top = y + 'px';
            staff.appendChild(line);
        }
        
        // Дополнительные линии снизу
        for (let i = 0; i < STAFF_LOWER_LEDGER_COUNT; i++) {
            const y = STAFF_MAIN_BOTTOM + (i + 1) * STAFF_LINE_SPACING - verticalOffset;
            const line = document.createElement('div');
            line.className = 'staff-line';
            line.style.top = y + 'px';
            line.style.opacity = '0.5';
            staff.appendChild(line);
        }
    }
    
    // Скрипичный ключ в начале строки
    drawClef(staff) {
        const clef = document.createElement('div');
        clef.className = 'staff-clef';
        clef.textContent = '\uD834\uDD1E'; // U+1D11E, скрипичный ключ
        clef.title = t('staff.clef');
        staff.appendChild(clef);
    }
    
    // Левый край последнего такта в координатах стана
    lastMeasureLeft() {
        if (!this.notes.length) return null;

        const measure = this.measureBeats();
        const slot = this.slotWidth();
        let total = 0;
        this.notes.forEach(element => { total += this.elementBeats(element); });

        const lastStart = Math.max(0, Math.floor((total - 1e-6) / measure) * measure);
        let beat = 0;

        for (let i = 0; i < this.notes.length; i++) {
            const element = this.notes[i];
            const beats = this.elementBeats(element);

            if (beat + beats > lastStart + 1e-6) {
                const share = beats > 0 ? Math.max(0, (lastStart - beat) / beats) : 0;
                return element.x - slot / 2 + slot * share;
            }

            beat += beats;
        }

        return null;
    }

    // Новую ноту ставим только в последнем такте последней строки: промах по
    // стану при правке иначе добавлял в конец мелодии лишнюю ноту
    canAddNoteAt(event) {
        if (!this.notes.length) return true;

        const marker = event.currentTarget;
        const index = this.staffContainers.findIndex(node => node.contains(marker));
        if (index === -1) return true;

        const lastSystem = this.notes[this.notes.length - 1].system;
        if (index !== lastSystem) return false;

        const from = this.lastMeasureLeft();
        if (from === null) return true;

        const box = this.staffContainers[index].getBoundingClientRect();
        const zoom = this.systemScaleValue || 1;
        const x = (event.clientX - box.left) / zoom;

        return x >= from - 1;
    }
    drawPositionMarkers(staff) {
        this.positions.forEach(position => {
            const marker = document.createElement('div');
            marker.className = 'position-marker';
            marker.style.top = (position.y - 25) + 'px';
            marker.style.left = '0'; // Начинаем от левого края
            marker.style.width = '100%'; // Занимаем всю ширину
            // Ниже C3 приложение не работает, маркеры этих позиций не показываем
            if (position.id < 8) { marker.style.display = 'none'; }
            marker.setAttribute('data-position-id', position.id);
            marker.setAttribute('title', t('marker.title', { name: position.displayName, position: position.id }));
            
            marker.addEventListener('click', (e) => {
                e.stopPropagation();
                // Только последний такт: промах по стану не должен добавлять ноту
                if (!this.canAddNoteAt(e)) {
                this.updateStatus(t('status.addOnlyInLastBar'));
                return;
            }

                this.addNote(position.id);
            });
            
            staff.appendChild(marker);
        });
    }
    
    // Добавление ноты. insertIndex не задан - нота встаёт в конец мелодии.
    addNote(positionId, noteName = null, insertIndex = null, options = {}) {
        // Откат запоминаем до изменения, и только для ручных действий:
        // при загрузке мелодии ноты добавляются пачкой и история не нужна
        if (!options.silent) this.pushHistory();
        // Если передан noteName, используем его для получения правильной информации о ноте
        let noteInfo;
        let position;
        
        if (noteName) {
            // Получаем информацию о ноте по имени (учитывает диезы/бемоли)
            noteInfo = this.getNoteInfoByName(noteName);
            // Находим позицию для этой ноты
            position = this.positions.find(p => p.id === noteInfo.positionId);
        } else {
            // Используем positionId для получения базовой информации
            position = this.positions.find(p => p.id === positionId);
            if (position) {
                // Получаем информацию о ноте по имени из позиции
                noteInfo = this.getNoteInfoByName(position.name);
            }
        }
        
        if (!position || !noteInfo) return null;
        
        const noteId = 'note_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);

    // Длительность берём у последнего элемента мелодии: четвертная остаётся
    // только для первой ноты. При вставке в середину длительность задаёт
    // вызывающий, поэтому там наследование не мешает
    const previous = this.notes.length ? this.notes[this.notes.length - 1] : null;
    const inherit = previous && insertIndex === null ? previous : null;
        
        const note = {
            id: noteId,
            element: null,
            isRest: false,
            positionId: noteInfo.positionId,
            noteName: noteInfo.displayName,
            displayName: noteInfo.displayName,
            accidental: this.accidentalOf(noteInfo.displayName),
            fingering: this.fingeringFor(noteInfo.displayName).fingering,
            fingeringBase: this.fingeringFor(noteInfo.displayName).fingering ? this.fingeringFor(noteInfo.displayName).fingering.replace(/_v\d+\.jpg$/, '') : null,
            hasFingering: this.fingeringFor(noteInfo.displayName).hasFingering,
            variants: this.fingeringFor(noteInfo.displayName).variants || 1,
            currentVariant: 1,
            duration: inherit ? (inherit.duration || 4) : 4,
            dotted: inherit ? Playback.dotCount(inherit.dotted) : 0,
            stemUp: this.stemUpFor(null, position.y),
            x: 0,
            y: position.y,
            hasBarLine: false, // Тактовая черта после ноты (ручной режим)
            repeatStart: false, // Начало репризы перед нотой
            repeatEnd: false, // Конец репризы после ноты
            crossesBoundary: false // Нота переходит через границу такта
        };
        
        this.buildElementDom(note);
        // Массовая загрузка (файл, автосохранение, откат) - без анимации
        // появления: она сдвигает ноту на 10px через transform, и нарисованные
        // в этот момент рёбра, лиги и знаки съезжают (раздел 12)
        if (options.silent) note.element.classList.remove('fade-in');
        this.insertElement(note, insertIndex, !!options.silent);
        
        if (!options.silent) {
            this.selectNote(noteId);
            this.updateStatus(t('status.addedNote', { name: noteInfo.displayName, position: noteInfo.positionId }));
            this.scheduleAutosave();
            this.scrollToRight();
            this.playNotePreview(note);
        }
        
        return noteId;
    }
    
    // Добавление паузы. insertIndex не задан - пауза встаёт в конец мелодии.
    addRest(insertIndex = null, options = {}) {
        // Как и у ноты: история только для ручной вставки паузы
        if (!options.silent) this.pushHistory();
        const restId = 'rest_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);

        // Пауза берёт длительность у последнего элемента - так же, как нота
        const previousRest = this.notes.length ? this.notes[this.notes.length - 1] : null;
        const inheritRest = previousRest && insertIndex === null ? previousRest : null;
        
        const rest = {
            id: restId,
            element: null,
            isRest: true,
            positionId: null,
            noteName: null,
            displayName: t('rest.word'),
            accidental: '',
            fingering: null,
            fingeringBase: null,
            hasFingering: false,
            variants: 1,
            currentVariant: 1,
            duration: inheritRest ? (inheritRest.duration || 4) : 4,
            dotted: inheritRest ? Playback.dotCount(inheritRest.dotted) : 0,
            stemUp: false,
            x: 0,
            y: STAFF_MIDDLE_LINE_Y, // пауза стоит у средней линии
            hasBarLine: false,
            repeatStart: false,
            repeatEnd: false,
            crossesBoundary: false
        };
        
        this.buildElementDom(rest);
        // Паузы при тихой загрузке тоже без анимации появления
        if (options.silent) rest.element.classList.remove('fade-in');
        this.insertElement(rest, insertIndex, !!options.silent);
        
        if (!options.silent) {
            this.selectNote(restId);
            this.updateStatus(t('status.addedRest'));
            this.scheduleAutosave();
            this.scrollToRight();
        }
        
        return restId;
    }
    
    // Создаёт DOM элемента: знак ноты или паузы, окошко длительности и подпись названия
    buildElementDom(element) {
        const anchor = document.createElement('div');
        anchor.className = 'note-anchor fade-in' + (element.isGrace ? ' is-grace' : '');
        anchor.id = element.id;
        if (element.isGrace) anchor.setAttribute('data-grace', '1');
        anchor.setAttribute('data-type', element.isRest ? 'rest' : 'note');
            // Высокие ноты: окошко длительности показываем ниже ноты,
            // сверху ему не хватает места и его закрывает шапка строки
            if (!element.isRest && element.y < 50) anchor.setAttribute('data-high', '1');
        anchor.setAttribute('data-stem', element.stemUp ? 'up' : 'down');
        anchor.setAttribute('data-element-id', element.id);
        
        anchor.innerHTML = this.glyphMarkup(element) +
            this.durationPanelMarkup(element) +
            (this.showNoteNames && !element.isRest ? `<div class="note-label">${this.displayNoteName(element.noteName)}</div>` : '');
        this.syncNoteLabel(element);
        
        anchor.addEventListener('click', (e) => {
            e.stopPropagation();
            // На планшете после долгого нажатия ждём второе касание - оно задаст конец
            if (this.rangeMode && this.selectionAnchorId && this.selectionAnchorId !== element.id) {
                this.rangeMode = false;
                this.selectRangeTo(element.id);
                return;
            }
            this.rangeMode = false;
            // Во время игры клик по ноте переносит проигрывание сюда и не
            // выделяет ноту: так удобно перескочить на нужное место на слух
            if (this.melodyPlayer && this.melodyPlayer.playing &&
                !e.ctrlKey && !e.metaKey && !e.shiftKey &&
                typeof this.playFromElement === 'function') {
                this.playFromElement(element);
                return;
            }
            // Shift - диапазон, Ctrl - добавить или убрать одну ноту
            this.selectNote(element.id, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey });
            // По клику слышно высоту ноты. Именно по клику, а не при выделении:
            // выделение ставится и программно - при загрузке мелодии, удалении,
            // перестановке, - и звук там был бы лишним.
            this.playNotePreview(element);
        });

        // Планшет: браузерное меню по долгому нажатию на ноте не нужно,
        // оно мешает ставить диапазон
        anchor.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.startRangeSelection(element.id);
        });

        anchor.addEventListener('touchstart', (e) => {
            if (e.touches && e.touches.length > 1) return;
            this.clearLongPress();
            this.longPressTimer = setTimeout(() => this.startRangeSelection(element.id), 450);
        }, { passive: true });

        ['touchend', 'touchmove', 'touchcancel'].forEach((type) => {
            anchor.addEventListener(type, () => this.clearLongPress(), { passive: true });
        });
        
        // Анимация появления сдвигает ноту (transform: translateY), поэтому
        // рёбра и лиги, нарисованные во время неё, съезжают на 10px.
        // После окончания анимации перерисовываем слой знаков заново
        anchor.addEventListener('animationend', () => this.drawNotationCurves());
        
        this.bindDurationPanel(anchor, element);
        
        element.element = anchor;
        // Предварительно в первую строку: раскладка перенесёт элемент куда надо
        (this.staffContainers[0] || this.container).appendChild(anchor);
        return anchor;
    }
    
    glyphMarkup(element) {
        if (element.isRest) {
            return NoteSymbols.restSvg({ duration: element.duration, dotted: element.dotted });
        }
        return NoteSymbols.noteSvg({
            duration: element.duration,
            dotted: element.dotted,
            stemUp: element.stemUp,
            // Знак для показа: план учитывает ключ, такт и настройку дублирования
            accidental: element.shownAccidental !== undefined && element.shownAccidental !== null
                ? element.shownAccidental : element.accidental,
            grace: !!element.isGrace,
            graceSlash: this.graceSlashFor(element),
            // Рёбра из MusicXML: флажки не рисуем, штиль тянется до ребра
            beamed: this.isBeamed(element),
            stemLength: element.beamStemLength || 0,
            // Скобки вокруг головки из MusicXML (<notehead parentheses="yes">)
            parentheses: !!element.noteheadParens
        });
    }
    
    // Нота входит в замкнутую группу рёбер? Тогда флажок ей не нужен.
    // Одиночные continue/end без начала (после удаления ноты) - не группа
    isBeamed(element) {
        if (!element || element.isGrace || !element.beams || !element.beams.length) return false;
        const index = this.notes.indexOf(element);
        if (index < 0) return false;
        const primaryOf = note => (note.beams || []).filter(beam => beam.number === 1)[0] || null;
        const primary = primaryOf(element);
        if (!primary) return false;
        if (primary.value === 'begin' || primary.value === 'continue') {
            for (let i = index + 1; i < this.notes.length; i++) {
                const next = primaryOf(this.notes[i]);
                if (!next) return false;
                if (next.value === 'continue') continue;
                return next.value === 'end';
            }
            return false;
        }
        if (primary.value === 'end') {
            for (let i = index - 1; i >= 0; i--) {
                const previous = primaryOf(this.notes[i]);
                if (!previous) return false;
                if (previous.value === 'continue') continue;
                return previous.value === 'begin';
            }
        }
        return false;
    }

    // Пользователь сменил длительность - рёбра всей группы из файла
    // к ней больше не относятся: снимаем их и вернём обычные флажки
    clearBeamGroup(element) {
        if (!element || !element.beams || !element.beams.length) return;
        const index = this.notes.indexOf(element);
        if (index < 0) {
            delete element.beams;
            return;
        }
        const primaryOf = note => (note.beams || []).filter(beam => beam.number === 1)[0] || null;
        let first = index;
        let last = index;
        while (first > 0) {
            const previous = primaryOf(this.notes[first - 1]);
            if (!previous || (previous.value !== 'begin' && previous.value !== 'continue')) break;
            first--;
        }
        while (last + 1 < this.notes.length) {
            const next = primaryOf(this.notes[last + 1]);
            if (!next || (next.value !== 'continue' && next.value !== 'end')) break;
            last++;
        }
        for (let i = first; i <= last; i++) {
            const note = this.notes[i];
            delete note.beams;
            delete note.beamStemLength;
            delete note.beamRenderKey;
            // Флажки возвращаются сразу, не дожидаясь слоя
            if (note.element) this.refreshElement(note);
        }
    }

    // Направление штиля: если файл задал <stem> - держим его,
    // иначе по правилу: низкие вверх, высокие вниз
    stemUpFor(element, y) {
        if (element && element.stem === 'up') return true;
        if (element && element.stem === 'down') return false;
        return y > STAFF_MIDDLE_LINE_Y;
    }

    // Нужна ли черта у форшлага: по файлу, всегда или никогда
    graceSlashFor(element) {
        if (!element || !element.isGrace) return false;
        if (this.graceSlashMode === 'always') return true;
        if (this.graceSlashMode === 'never') return false;
        return !!element.graceSlash;
    }

    // Перерисовка знаков после смены режима
    applyGraceSlashMode(mode, silent = false) {
        this.graceSlashMode = (mode === 'always' || mode === 'never') ? mode : 'file';

        const field = document.getElementById('grace-slash-mode');
        if (field && field.value !== this.graceSlashMode) field.value = this.graceSlashMode;

        this.notes.forEach(note => {
            if (note.isGrace && note.element) this.refreshElement(note);
        });
        this.drawNotationCurves();

        if (!silent) this.scheduleAutosave();
        return this.graceSlashMode;
    }

    // Название длительности на текущем языке
    durationLabel(value) {
        const key = 'duration.' + value;
        const translated = t(key);
        return translated === key ? NoteSymbols.durationInfo(value).label : translated;
    }
    
    // Подпись кнопки точек: сколько точек стоит у ноты
    // Три отдельные кнопки: одна, две и три точки. Окошко показывается
    // только у выделенной ноты, поэтому место есть
    dotsChoiceMarkup(element) {
        const current = Playback.dotCount(element.dotted);
        let markup = '<span class="dot-choices">';
    
        for (let count = 1; count <= 3; count++) {
            const dots = '•'.repeat(count);
            const active = current === count ? ' active' : '';
            markup += `<button type="button" class="dot-choice${active}" data-dots="${count}" ` +
                `title="${t('duration.dot' + count)}">${dots}</button>`;
        }
    
        return markup + '</span>';
    }
    durationPanelMarkup(element) {
        const options = NoteSymbols.DURATIONS.map(item =>
            `<button type="button" class="duration-option${item.value === element.duration ? ' active' : ''}" ` +
            `data-duration="${item.value}">${this.durationLabel(item.value)}</button>`
        ).join('');
        
        return '<div class="duration-panel">' +
            `<button type="button" class="duration-btn" title="${t('duration.buttonTitle')}">` +
            NoteSymbols.durationInfo(element.duration).short + '</button>' +
            this.dotsChoiceMarkup(element) +
            `<div class="duration-menu">${options}</div>` +
            '</div>';
    }
    
    bindDurationPanel(anchor, element) {
        const button = anchor.querySelector('.duration-btn');
        const menu = anchor.querySelector('.duration-menu');
        const dotChoices = anchor.querySelectorAll('.dot-choice');
        
        button.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggleDurationMenu(menu, anchor);
        });
        
        menu.querySelectorAll('.duration-option').forEach(option => {
            option.addEventListener('click', (e) => {
                e.stopPropagation();
                this.closeDurationMenus();
                this.setElementDuration(element, parseInt(option.dataset.duration, 10));
            });
        });
        
        anchor.querySelectorAll('.dot-choice').forEach(choice => {             choice.addEventListener('click', (e) => {                 e.stopPropagation();                 const count = Number(choice.dataset.dots);                 const current = Playback.dotCount(element.dotted);                 this.setElementDotted(element, current === count ? 0 : count);             });         });
    }
    
    toggleDurationMenu(menu, anchor) {
        const wasOpen = menu.classList.contains('open');
        this.closeDurationMenus();
        if (!wasOpen) this.openDurationMenu(menu, anchor);
    }
    
    // Меню показывается поверх всего: переносим его в body и ставим по координатам
    // кнопки, иначе его обрезают контейнеры стана, а соседние ноты перекрывают.
    openDurationMenu(menu, anchor) {
        const button = anchor.querySelector('.duration-btn');
        if (!button) return;
        
        if (!menu.__origin) menu.__origin = menu.parentElement;
        
        document.body.appendChild(menu);
        menu.classList.add('open');
        anchor.classList.add('menu-open');
        
        const buttonRect = button.getBoundingClientRect();
        const menuRect = menu.getBoundingClientRect();
        
        // Над кнопкой, а если не влезает - под ней
        let top = buttonRect.top - menuRect.height - 4;
        if (top < 4) top = buttonRect.bottom + 4;
        
        let left = buttonRect.left + buttonRect.width / 2 - menuRect.width / 2;
        left = Math.max(4, Math.min(left, window.innerWidth - menuRect.width - 4));
        
        menu.style.left = Math.round(left) + 'px';
        menu.style.top = Math.round(top) + 'px';
    }
    
    closeDurationMenus() {
        document.querySelectorAll('.duration-menu.open').forEach(menu => {
            menu.classList.remove('open');
            menu.style.left = '';
            menu.style.top = '';
            if (menu.__origin && menu.parentElement !== menu.__origin) {
                menu.__origin.appendChild(menu);
            }
        });
        document.querySelectorAll('.note-anchor.menu-open').forEach(anchor => anchor.classList.remove('menu-open'));
    }
    
    setElementDuration(element, duration, options = {}) {
        if (!duration || element.duration === duration) return;
        
        if (options.history !== false) this.pushHistory();
        
        element.duration = duration;
        // Пользователь выбрал длительность сам: точное время из файла больше
        // не главнее, иначе нота играла бы по-старому
        delete element.beats;
        // Рёбра из файла к новой длительности не относятся
        this.clearBeamGroup(element);
        this.refreshElement(element);
        // Длительность влияет на границы тактов, поэтому черты пересчитываем
        if (!options.silent) {
            this.relayout();
            this.updateStatus(t(element.dotted ? 'status.durationSetDotted' : 'status.durationSet',
                { name: this.durationLabel(duration) }));
            this.scheduleAutosave();
        }
    }
    
    setElementDotted(element, dotted, options = {}) {
        const count = Playback.dotCount(dotted);
        if (Playback.dotCount(element.dotted) === count) return;
        
        if (options.history !== false) this.pushHistory();
        element.dotted = count;
        delete element.beats;
        this.refreshElement(element);
        // Точка меняет длительность, а значит и границы тактов
        if (!options.silent) {
            this.relayout();
            this.updateStatus(t('status.dotsSet', { count: count }));
            this.scheduleAutosave();
        }
    }
    
    // Перерисовка знака и окошка длительности без изменения положения элемента
    // Подпись ноты при штиле вниз - под штилем и ниже рёбер: при штиле
    // вверх подпись остаётся под головкой (14px от центра)
    syncNoteLabel(element) {
        if (!element || !element.element || element.isRest) return;
        const label = element.element.querySelector('.note-label');
        if (!label) return;
        const top = element.stemUp ? 14 : ((element.beamStemLength || 44) + 8);
        label.style.top = top + 'px';
    }

    refreshElement(element) {
        const anchor = element.element;
        if (!anchor) return;
        
        const svg = anchor.querySelector('.glyph-svg');
        if (svg) {
            const holder = document.createElement('div');
            holder.innerHTML = this.glyphMarkup(element);
            svg.replaceWith(holder.firstElementChild);
        }
        this.syncNoteLabel(element);
        
        const button = anchor.querySelector('.duration-btn');
        if (button) {
            button.textContent = NoteSymbols.durationInfo(element.duration).short;
            button.title = t('duration.buttonTitle');
        }
        
        const dotLabel = anchor.querySelector('.dot-toggle');
        if (dotLabel) dotLabel.title = t('duration.dotTitle');
        
        anchor.querySelectorAll('.duration-option').forEach(option => {
            const value = parseInt(option.dataset.duration, 10);
            option.textContent = this.durationLabel(value);
            option.classList.toggle('active', value === element.duration);
        });
        
        const dotChoices = anchor.querySelectorAll('.dot-choice');         const currentDots = Playback.dotCount(element.dotted);         dotChoices.forEach(node => {             node.classList.toggle('active', Number(node.dataset.dots) === currentDots);         });
    }
    
    // Вставка элемента в мелодию и полный пересчёт раскладки
    // skipRelayout - для массовой загрузки: перерисовывать после каждого
    // элемента нельзя, иначе получается квадрат по времени и большие мелодии
    // встают намертво. Вызывающий обязан перерисовать всё один раз в конце.
    insertElement(element, insertIndex, skipRelayout) {
        const index = (insertIndex === null || insertIndex === undefined ||
            insertIndex < 0 || insertIndex > this.notes.length)
            ? this.notes.length
            : insertIndex;
        
        this.notes.splice(index, 0, element);
        
        if (!skipRelayout) this.relayout();
    }
    
    relayout() {
        // Лиги и триоли рисуем после перестройки: стан успевает разложиться
        clearTimeout(this.notationTimer);
        this.notationTimer = setTimeout(() => this.drawNotationCurves(), 0);
        this.closeDurationMenus();
        this.updateNotePositions();
        // Знаки альтерации зависят от тактов и ключа: пересчитываем после раскладки
        this.refreshAccidentals();
        this.updateNoteCount();
        this.updateAllFingerings();
        this.updateFileButtons();
        this.applyFragmentMarks();
        this.updateFragmentInfo();
        this.updateFragmentButtons();
    }
    
    // На пустом стане сохранять нечего, поэтому кнопки сохранения гаснут
    updateFileButtons() {
        const hasNotes = this.notes.length > 0;
        
        ['btn-save', 'btn-midi-save', 'btn-print'].forEach(id => {
            const button = document.getElementById(id);
            if (button) button.disabled = !hasNotes;
        });
    }
    
    selectedIndex() {
        return this.notes.findIndex(n => n.id === this.selectedNoteId);
    }
    
    scrollToRight() {
        // Во время отката и массовых вставок вид не дёргаем: место на стане
        // возвращает сам откат, а прыжок вправо его перебивает
        if (this.restoring || this.suspendHistory) return;
        // Прокручиваем scrollable-area вправо, чтобы новый элемент был виден
        setTimeout(() => {
            const scrollableArea = document.querySelector('.scrollable-area');
            if (scrollableArea) {
                scrollableArea.scrollLeft = scrollableArea.scrollWidth - scrollableArea.clientWidth;
            }
        }, 50);
    }
    
    selectNote(noteId, options = {}) {
        const clicked = this.notes.find(n => n.id === noteId);
        if (!clicked) return;

        // Ctrl - добавить или убрать одну ноту, Shift - выделить диапазон
        if (options.toggle) { this.toggleNoteSelection(noteId); return; }
        if (options.range && this.selectionAnchorId) { this.selectRangeTo(noteId); return; }

        // Обычный клик: одна нота. Повторный клик по ней снимает выделение
        if (this.selectedNoteId === noteId && this.selectedIds.length <= 1) {
            this.deselectNote();
            return;
        }

        this.clearSelectionMarks();
        
        this.setNoteSelected(noteId, true);
        this.selectedNoteId = noteId;
        this.selectionAnchorId = noteId;
        this.afterSelectionChange();
    }

    // Отрисовка выделения в одном месте - и для одной ноты, и для набора
    afterSelectionChange() {
        const note = this.notes.find(n => n.id === this.selectedNoteId);
        if (!note) { this.deselectNote(); return; }
        if (!this.selectionAnchorId) this.selectionAnchorId = note.id;
        const many = this.selectedIds.length > 1;
        
        document.getElementById('selected-note').textContent = many
            ? t('status.selectedMany', { n: this.selectedIds.length })
            : (note.isRest ? t('rest.word') : note.displayName);
        document.getElementById('selected-note-info').textContent = many
            ? t('status.selectedManyHint')
            : (note.isRest
            ? t(note.dotted ? 'rest.infoDotted' : 'rest.info', { name: this.durationLabel(note.duration) })
            : `${note.displayName} (позиция ${note.positionId})`);
        
        // Включаем кнопки управления нотой; у паузы высоты нет
        document.getElementById('btn-note-up').disabled = note.isRest;
        document.getElementById('btn-note-down').disabled = note.isRest;
        document.getElementById('btn-delete-note').disabled = false;
        // Лиги и триоли доступны, когда есть выделенные ноты
        const hasNotes = !note.isRest || this.selectedElements().some(n => !n.isRest);
        ['btn-tie', 'btn-slur', 'btn-tuplet3', 'btn-tuplet5', 'btn-duration-longer', 'btn-duration-shorter'].forEach(id => {
            const button = document.getElementById(id);
            if (button) button.disabled = !hasNotes;
        });
        // Вставить можно перед выделенным, поэтому кнопка живёт вместе с удалением
        document.getElementById('btn-insert-note').disabled = false;
        
        // Кнопки тактовых черт и репризы зависят от выделения
        this.updateBarLineButtons();
        this.updateNotationButtons();
        // Отметки фрагмента ставятся на выделенную ноту
        this.updateFragmentButtons();

        // При выделении двух и более нот окошко длительности на ноте убираем:
        // длительность меняют кнопки в панели, а точки остаются точечной правкой
        const multiSelected = this.selectedIds.length > 1;
        document.body.classList.toggle('many-selected', multiSelected);
        if (multiSelected) this.closeDurationMenus();
        
        // Обновляем аппликатуры
        this.updateFingering(note);
        
        this.updateStatus(many
            ? t('status.selectedMany', { n: this.selectedIds.length })
            : (note.isRest ? t('status.selectedRest') : t('status.selectedNote', { name: note.displayName })));
    }
    
    deselectNote() {
        // Снимаем выделение - убираем и окошко длительности: на планшете
        // оно оставалось открытым после повторного нажатия по ноте
        this.closeDurationMenus();
        this.clearSelectionMarks();
        document.body.classList.remove('many-selected');
        
        this.selectedNoteId = null;
        this.selectionAnchorId = null;
        document.getElementById('selected-note').textContent = t('app.none');
        document.getElementById('selected-note-info').textContent = t('staff.noSelection');
        
        // Отключаем кнопки управления
        document.getElementById('btn-note-up').disabled = true;
        document.getElementById('btn-note-down').disabled = true;
        document.getElementById('btn-delete-note').disabled = true;
        ['btn-tie', 'btn-slur', 'btn-tuplet3', 'btn-tuplet5', 'btn-duration-longer', 'btn-duration-shorter'].forEach(id => {
            const button = document.getElementById(id);
            if (button) button.disabled = true;
        });
        document.getElementById('btn-insert-note').disabled = true;
        
        // Очищаем аппликатуры
        this.clearFingering();
        this.updateBarLineButtons();
        this.updateNotationButtons();
        this.updateFragmentButtons();

        // При выделении двух и более нот окошко длительности на ноте убираем:
        // длительность меняют кнопки в панели, а точки остаются точечной правкой
        const multiSelected = this.selectedIds.length > 1;
        document.body.classList.toggle('many-selected', multiSelected);
        if (multiSelected) this.closeDurationMenus();
        
        this.updateStatus(t('status.deselected'));
    }
    
    // Имя ноты в spelling текущего режима подписей: в файле нота может быть
    // записана бемолем, а последовательность подъёма-опускания идёт диезами
    nameInCurrentMode(name) {
        if (!name) return name;
        const mode = this.displayMode === 'flats' ? 'flats' : 'sharps';
        // Последовательность подъёма-опускания записана одним spelling,
        // поэтому имя приводим к нему: иначе бемоль из файла не сдвинется
        return this.convertNoteName ? this.convertNoteName(name, mode) : name;
    }

    // Длительность для всего выделения: шаг вверх или вниз по лесенке.
    // Точки сюда не входят: они остаются точечной правкой одной ноты
    changeSelectionDuration(direction) {
        const targets = this.selectedElements();
        if (!targets.length) return false;

        const movable = targets.filter(element => {
            const index = DURATION_LADDER.indexOf(Number(element.duration));
            if (index === -1) return false;
            const next = index - direction;
            return next >= 0 && next < DURATION_LADDER.length;
        });

        if (!movable.length) {
            this.updateStatus(t('status.durationLimit'));
            return false;
        }

        // Одно нажатие - один шаг отката: длительность меняется у всего набора,
        // а setElementDuration пишет историю сам, поэтому запись приостанавливаем
        this.pushHistory();
        this.suspendHistory = true;
        movable.forEach(element => {
            const index = DURATION_LADDER.indexOf(Number(element.duration));
            this.setElementDuration(element, DURATION_LADDER[index - direction], { silent: true });
        });
        this.suspendHistory = false;

        this.relayout();
        this.updateStatus(t('status.durationChangedMany', { n: movable.length }));
        this.scheduleAutosave();
        return true;
    }

    // === Лиги и триоли: постановка и снятие ===

    // Лига связующая: соединяет выделенные ноты одной высоты.
    // Одна нота связывается со следующей, если высота совпадает
    toggleTie() {
        const notes = this.selectedElements().filter(n => !n.isRest);
        if (!notes.length) return this.updateStatus(t('status.needNotes'));

        const pairs = [];
        if (notes.length === 1) {
            const index = this.notes.indexOf(notes[0]);
            const next = this.notes[index + 1];
            if (!next || next.isRest || next.noteName !== notes[0].noteName) {
                return this.updateStatus(t('status.tieNeedsSamePitch'));
            }
            pairs.push([notes[0], next]);
        } else {
            for (let i = 0; i + 1 < notes.length; i++) {
                if (notes[i].noteName !== notes[i + 1].noteName) {
                    return this.updateStatus(t('status.tieNeedsSamePitch'));
                }
                pairs.push([notes[i], notes[i + 1]]);
            }
        }

        // Если все пары уже связаны, нажатие снимает лигу
        const allTied = pairs.every(pair => pair[0].tiedToNext);
        // История пишется перед каждой парой: отмена снимает лиги по одной
        pairs.forEach(pair => {
            this.pushHistory();
            pair[0].tiedToNext = !allTied;
        });
        this.afterNotationChange(allTied ? t('status.tieRemoved', { n: pairs.length }) : t('status.tieAdded', { n: pairs.length }));
        return true;
    }

    // Фразировочная лига: от первой выделенной до последней
    toggleSlur() {
        const notes = this.selectedElements().filter(n => !n.isRest);
        if (notes.length < 2) return this.updateStatus(t('status.needTwoNotes'));

        const first = notes[0];
        const last = notes[notes.length - 1];
        const already = first.slurStart && last.slurEnd;

        if (already) {
            this.pushHistory();
            first.slurStart = false;
            last.slurEnd = false;
            this.afterNotationChange(t('status.slurRemoved'));
        } else {
            // Снимаем прежние метки внутри выбранного, чтобы не спорили
            notes.forEach(note => {
                if (!note.slurStart && !note.slurEnd) return;
                this.pushHistory();
                note.slurStart = false;
                note.slurEnd = false;
            });
            this.pushHistory();
            first.slurStart = true;
            last.slurEnd = true;
            this.afterNotationChange(t('status.slurAdded', { n: notes.length }));
        }
        return true;
    }

    // Триоль или квинтоль на выделенные: 3 в времени 2, 5 в времени 4
    setTuplet(actual) {
        const notes = this.selectedElements().filter(n => !n.isRest);
        if (notes.length < 2) return this.updateStatus(t('status.needTwoNotes'));

        const normal = actual === 3 ? 2 : 4;
        const already = notes.every(n => n.tuplet && n.tuplet.actual === actual);

        // Группа ставится и снимается целиком: отмена возвращает всю триоль
        // разом, а не уменьшает её по одной ноте
        this.pushHistory();
        notes.forEach(note => {
            if (already) delete note.tuplet;
            else note.tuplet = { actual: actual, normal: normal };
        });
        this.afterNotationChange(already
            ? t('status.tupletRemoved')
            : t('status.tupletAdded', { actual: actual, n: notes.length }));
        return true;
    }

    // Состояние кнопок лиг: если выделенное уже связано, кнопка показывает
    // снятие - иначе на планшете не догадаться, что повторное нажатие убирает
    updateNotationButtons() {
        const notes = this.selectedElements().filter(n => !n.isRest);

        // Связующая: у одной выделенной ноты лига уходит на следующую,
        // у набора связываются все соседние пары
        let tieActive = false;
        if (notes.length === 1) {
            const index = this.notes.indexOf(notes[0]);
            const next = this.notes[index + 1];
            tieActive = !!notes[0].tiedToNext && !!next &&
                !next.isRest && next.noteName === notes[0].noteName;
        } else if (notes.length > 1) {
            tieActive = notes.every((note, i) => i === notes.length - 1 || note.tiedToNext);
        }

        const slurActive = notes.length > 1 &&
            !!notes[0].slurStart && !!notes[notes.length - 1].slurEnd;
        const tuplet3 = notes.length > 1 && notes.every(n => n.tuplet && n.tuplet.actual === 3);
        const tuplet5 = notes.length > 1 && notes.every(n => n.tuplet && n.tuplet.actual === 5);

        [
            ['btn-tie', tieActive, 'btn.tie', 'btn.tie.off'],
            ['btn-slur', slurActive, 'btn.slur', 'btn.slur.off'],
            ['btn-tuplet3', tuplet3, 'btn.tuplet3', 'btn.tuplet3.off'],
            ['btn-tuplet5', tuplet5, 'btn.tuplet5', 'btn.tuplet5.off']
        ].forEach(([id, active, onKey, offKey]) => {
            const button = document.getElementById(id);
            if (!button) return;
            button.classList.toggle('active', !!active);
            const span = button.querySelector('span');
            if (!span) return;
            const key = active ? offKey : onKey;
            if (span.getAttribute('data-i18n') === key) return;
            span.setAttribute('data-i18n', key);
            span.textContent = t(key);
        });
    }

    // После смены лиг или триолей: перестроить стан, перерисовать, сохранить
    afterNotationChange(message) {
        this.updateNotationButtons();
        this.relayout();
        this.drawNotationCurves();
        this.updateStatus(message);
        this.scheduleAutosave();
    }

    // === Множественное выделение ===

    isNoteSelected(noteId) {
        return this.selectedIds.indexOf(noteId) >= 0;
    }

    // Пометить ноту выбранной или снять пометку
    setNoteSelected(noteId, on) {
        const note = this.notes.find(n => n.id === noteId);
        if (!note || !note.element) return;
        
        if (on) {
            note.element.classList.add('selected');
            if (!this.isNoteSelected(noteId)) this.selectedIds.push(noteId);
        } else {
            note.element.classList.remove('selected');
            this.selectedIds = this.selectedIds.filter(id => id !== noteId);
        }
    }

    // Снять пометки со всех, набор очистить
    clearSelectionMarks() {
        this.selectedIds.forEach(id => {
            const note = this.notes.find(n => n.id === id);
            if (note && note.element) note.element.classList.remove('selected');
        });
        this.selectedIds = [];
    }

    // Долгое нажатие на планшете: нота становится началом диапазона,
    // следующее касание другой ноты задаст конец
    startRangeSelection(noteId) {
        this.clearLongPress();
        this.selectionAnchorId = noteId;
        this.rangeMode = true;
        if (!this.isNoteSelected(noteId)) {
            this.clearSelectionMarks();
            this.setNoteSelected(noteId, true);
            this.selectedNoteId = noteId;
            this.afterSelectionChange();
        }
        this.updateStatus(t('status.rangeStart'));
        if (navigator.vibrate) { try { navigator.vibrate(30); } catch (e) { /* необязательно */ } }
    }

    clearLongPress() {
        if (this.longPressTimer) {
            clearTimeout(this.longPressTimer);
            this.longPressTimer = null;
        }
    }

    // Ctrl+клик: нота входит в набор или выходит из него
    toggleNoteSelection(noteId) {
        if (this.isNoteSelected(noteId)) {
            this.setNoteSelected(noteId, false);
            if (this.selectedNoteId === noteId) {
                this.selectedNoteId = this.selectedIds[this.selectedIds.length - 1] || null;
            }
            if (!this.selectedNoteId) { this.deselectNote(); return; }
        } else {
            this.setNoteSelected(noteId, true);
            this.selectedNoteId = noteId;
        }
        this.afterSelectionChange();
    }

    // Shift+клик: диапазон от якоря до указанной ноты
    selectRangeTo(noteId) {
        const from = this.notes.findIndex(n => n.id === this.selectionAnchorId);
        const to = this.notes.findIndex(n => n.id === noteId);
        if (from < 0 || to < 0) return;
        
        this.clearSelectionMarks();
        const first = Math.min(from, to);
        const last = Math.max(from, to);
        for (let i = first; i <= last; i++) this.setNoteSelected(this.notes[i].id, true);
        this.selectedNoteId = noteId;
        this.afterSelectionChange();
    }

    // Shift+стрелка: расширить выделение на соседнюю ноту, якорь не двигаем
    extendSelectionBy(direction) {
        if (!this.selectedNoteId || !this.selectionAnchorId) return false;
        const current = this.notes.findIndex(n => n.id === this.selectedNoteId);
        const next = current + direction;
        if (current < 0 || next < 0 || next >= this.notes.length) return false;
        this.selectRangeTo(this.notes[next].id);
        return true;
    }

    // Ctrl+A: выделить всю мелодию
    selectAllNotes() {
        if (!this.notes.length) return false;
        this.clearSelectionMarks();
        this.notes.forEach(note => this.setNoteSelected(note.id, true));
        this.selectedNoteId = this.notes[this.notes.length - 1].id;
        this.selectionAnchorId = this.notes[0].id;
        this.afterSelectionChange();
        return true;
    }

    updateNoteCount() {
        const notes = this.notes.filter(n => !n.isRest).length;
        // Паузы сетки по длине записи не считаем: это не мелодия
        const rests = this.notes.filter(n => n.isRest && !n.gridRest).length;
        document.getElementById('note-count').textContent = rests > 0
            ? t('notes.countWithRests', { n: notes, m: rests, word: I18n.plural('rests.short', rests) })
            : t('notes.count', { n: notes });
    }
    
    changeSelectedNotePitch(direction) {
        if (!this.selectedNoteId) return false;
        
        const note = this.notes.find(n => n.id === this.selectedNoteId);
        if (!note) return false;
        
        if (note.isRest) {
            this.updateStatus(t('status.restNoPitch'));
            return false;
        }
        
        // Получаем следующую ноту в последовательности
        const newNoteName = this.getNextNoteInSequence(this.nameInCurrentMode(note.noteName), direction);
        
        if (newNoteName === note.noteName) {
            this.updateStatus(t('status.pitchLimit'));
            return false;
        }
        
        // Получаем информацию о новой ноте
        const newNoteInfo = this.getNoteInfoByName(newNoteName);
        
        // Находим позицию для новой ноты
        const newPosition = this.positions.find(p => p.id === newNoteInfo.positionId);
        if (!newPosition) {
            this.updateStatus(t('status.positionMissing', { position: newNoteInfo.positionId, name: newNoteName }));
            return false;
        }
        
        // Обновляем ноту
        this.pushHistory();
        note.positionId = newNoteInfo.positionId;
        note.noteName = newNoteName;
        note.displayName = newNoteInfo.displayName;
        note.accidental = this.accidentalOf(newNoteInfo.displayName);
        note.fingering = newNoteInfo.fingering;
        note.fingeringBase = newNoteInfo.fingering ? newNoteInfo.fingering.replace(/_v\d+\.jpg$/, '') : null;
        note.hasFingering = newNoteInfo.hasFingering;
        note.variants = newNoteInfo.variants || 1;
        // Выбранный вариант сохраняем, если он есть у новой ноты
        note.currentVariant = Math.min(note.currentVariant || 1, note.variants);
        if (note.fingeringBase) {
            note.fingering = `${note.fingeringBase}_v${note.currentVariant}.jpg`;
        }
        note.y = newPosition.y;
        note.stemUp = this.stemUpFor(note, newPosition.y);
        
        // Обновляем отображение
        note.element.style.top = newPosition.y + 'px';
        this.syncHighFlag(note.element, newPosition.y);
        note.element.setAttribute('data-stem', note.stemUp ? 'up' : 'down');
        this.syncHighFlag(note.element, newPosition.y);
        note.element.setAttribute('data-position-id', newNoteInfo.positionId);
        const label = note.element.querySelector('.note-label');
        if (label) label.textContent = this.displayNoteName(newNoteInfo.displayName);
        this.refreshElement(note);
        // Сменилась высота - могли смениться и знаки в этом такте
        this.refreshAccidentals();
        
        document.getElementById('selected-note').textContent = newNoteInfo.displayName;
        document.getElementById('selected-note-info').textContent = t('note.info', { name: newNoteInfo.displayName, position: newNoteInfo.positionId });
        
        // Обновляем аппликатуры
        this.updateFingering(note);
        
        this.updateStatus(t('status.noteChanged', { name: newNoteInfo.displayName }));
        this.scheduleAutosave();
        this.playNotePreview(note);
        return true;
    }
    
    // Признак высокой ноты: у нот у верха стана окошко длительности
    // раскрывается вниз, иначе его закрывает шапка строки. Признак надо
    // пересчитывать при каждом изменении высоты, а не только при создании
    syncHighFlag(element, y) {
        if (!element) return;
        if (y < 50) element.setAttribute('data-high', '1');
        else element.removeAttribute('data-high');
    }
    // Короткое звучание одной ноты: при постановке, клике и смене высоты,
    // чтобы сразу слышать, что получается. Во время проигрывания молчим,
    // а при массовой загрузке мелодии - тем более: там нот десятки.
    // Отсчёт перед началом: ровно один такт в темпе метронома.
    // В 4/4 это 4-3-2-1, в 3/4 - 3-2-1, в 2/4 - 2-1: первое число совпадает
    // с началом такта, дальше идут его доли, и после последней начинается игра.
    // Щелчки идут, только если включён метроном.
    // startElement - с какой ноты пойдёт игра: при повторе это начало круга
    runCountIn(callback, startElement) {
        const overlay = document.getElementById('count-in');
        const steps = this.countInSteps();
        const beatSeconds = this.countInBeatSeconds();

        // Прежний отсчёт снимаем: два таймера запустили бы игру дважды,
        // и мелодия зацикливалась бы на первой ноте
        this.clearCountIn();
        this.countInRunning = true;

        // Экран переводим сразу: за время отсчёта видно, откуда пойдёт игра
        this.followPlayback(startElement || this.notes[0], { instant: true });

        if (this.metronome && this.melodyPlayer) {
            this.melodyPlayer.countInClicks(steps, beatSeconds, true);
        }

        if (!overlay) {
            this.clearCountIn();
            callback();
            return;
        }

        let left = steps;
        overlay.textContent = left;
        overlay.hidden = false;

        this.countInTimer = setInterval(() => {
            left -= 1;

            if (left <= 0) {
                this.clearCountIn();
                callback();
                return;
            }

            overlay.textContent = left;
        }, Math.round(beatSeconds * 1000));
    }

    // Сколько счётов в отсчёте: целое число долей в такте. В 6/8 метроном
    // щёлкает четвертями, поэтому и отсчёт идёт по ним же
    countInSteps() {
        return Math.max(1, Math.round(this.measureBeats()));
    }

    // Длина одной доли отсчёта: ровно как у метронома, от темпа
    countInBeatSeconds() {
        const tempo = this.tempo > 0 ? this.tempo : 80;
        return 60 / tempo;
    }

    // Снять отсчёт: и таймер, и цифры
    clearCountIn() {
        if (this.countInTimer) {
            clearInterval(this.countInTimer);
            this.countInTimer = null;
        }

        this.countInRunning = false;

        const overlay = document.getElementById('count-in');
        if (overlay) {
            overlay.hidden = true;
            overlay.textContent = '';
        }
    }

    playNotePreview(element) {
        if (!element || element.isRest || this.loading) return false;
        if (!this.melodyPlayer || this.melodyPlayer.playing) return false;
        if (!Playback.audioSupported()) return false;
        
        const frequency = Playback.noteToFrequency(element.noteName || element.displayName, this.soundSemitones());
        if (!frequency) return false;
        
        const ctx = this.melodyPlayer.ensureContext();
        if (!ctx) return false;
        if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
        
        // Длительность берём у самой ноты, но в разумных пределах:
        // целая на медленном темпе тянулась бы слишком долго
        const seconds = Math.min(1.2, Math.max(0.35, Playback.secondsFor(element, this.tempo)));
        
        // Громкость и отключение основной линии действуют и здесь: при
        // нулевой громкости нота не звучит, но выделение работает
        const level = this.mainMuted ? 0 : (Number(this.mainVolume) || 0);
        if (level <= 0.001) return true;

        // Предыдущее озвучивание гасим: при частом нажатии стрелок ноты
        // иначе накладывались бы друг на друга
        this.stopNotePreview();
        this.previewVoices = this.melodyPlayer.scheduleNote(
            frequency, ctx.currentTime + 0.02, seconds, null, level) || [];
        
        return true;
    }
    
    // Погасить озвучивание отдельной ноты, не трогая проигрывание мелодии
    stopNotePreview() {
        const voices = this.previewVoices || [];
        this.previewVoices = [];
        
        voices.forEach(voice => {
            try { voice.stop(); } catch (e) { /* уже остановлен */ }
            try { voice.disconnect(); } catch (e) { /* уже отключён */ }
        });
    }
    
    // Перемещение по нотам стрелками: выделяем соседнюю и озвучиваем её
    moveSelection(direction) {        if (!this.notes.length) return false;
        
        const current = this.notes.findIndex(note => note.id === this.selectedNoteId);
        let index;
        
        if (current === -1) {
            // Ничего не выделено: идём с того края, в сторону которого шагаем
            index = direction > 0 ? 0 : this.notes.length - 1;
        } else {
            index = current + direction;
            if (index < 0 || index >= this.notes.length) return false;
        }
        
        const note = this.notes[index];
        this.selectNote(note.id);
        this.playNotePreview(note);
        
        // Во время проигрывания прокруткой управляет оно само
        if (!this.melodyPlayer || !this.melodyPlayer.playing) {
            this.followPlayback(note, { ensure: true });
        }
        
        return true;
    }
    
    // Выделенный элемент мелодии, если он есть
    selectedElement() {
        if (!this.selectedNoteId) return null;
        return this.notes.find(note => note.id === this.selectedNoteId) || null;
    }
    
    // Снимок мелодии для отката. Формат тот же, что и в файле сохранения,
    // поэтому восстановление идёт обычной загрузкой мелодии.
    historySnapshot() {
        const data = this.serializeMelody();
        return {
            elements: data.elements,
            settings: data.settings,
            // Место выделенной ноты: при восстановлении идентификаторы новые,
            // поэтому запоминаем позицию в мелодии, а не идентификатор
            selectedIndex: this.notes.findIndex(note => note.id === this.selectedNoteId)
        };
    }
    
    // Запомнить состояние перед изменением. Держим не больше HISTORY_LIMIT
    // шагов: больше обычного не откатывают, а память не бесконечная.
    pushHistory() {
        if (this.restoring || this.loading || this.suspendHistory) return;
        
        this.history.push(this.historySnapshot());
        if (this.history.length > HISTORY_LIMIT) this.history.shift();
        
        // Новое действие обрывает ветку возврата
        this.redoHistory.length = 0;
        this.updateHistoryButtons();
    }
    
    undo() {
        return this.stepHistory(this.history, this.redoHistory, 'status.undone', 'status.nothingToUndo');
    }
    
    redo() {
        return this.stepHistory(this.redoHistory, this.history, 'status.redone', 'status.nothingToRedo');
    }
    
    // Общий шаг отката и возврата: состояние уходит в обратную стопку
    stepHistory(from, to, doneKey, emptyKey) {
        if (!from.length) {
            this.updateStatus(t(emptyKey));
            return false;
        }
        
        to.push(this.historySnapshot());
        if (to.length > HISTORY_LIMIT) to.shift();
        
        // Запоминаем прокрутку: мелодия перестраивается целиком, и без этого
        // после отката нас возвращало бы к началу стана
        const scrollArea = document.querySelector('.scrollable-area');
        const scrollTop = scrollArea ? scrollArea.scrollTop : 0;
        const scrollLeft = scrollArea ? scrollArea.scrollLeft : 0;
        
        const target = from.pop();

        this.restoring = true;
        this.applyMelody(target);
        this.restoring = false;
        

        
        // Выделение берём из восстановленного состояния, а не из текущего:
        // иначе после добавления или вставки выделять было бы нечего
        const restoreIndex = target.selectedIndex;
        if (restoreIndex >= 0 && this.notes[restoreIndex]) {
            this.selectNote(this.notes[restoreIndex].id);
        }
        
        // Прокрутку возвращаем в самом конце: перестройка строк и выделение
        // ноты сдвигают вид после восстановления, поэтому возвращаем место
        // несколько раз - сразу, после кадра и после того, как строки устоятся
        if (scrollArea) {
            const keep = () => {
                scrollArea.scrollLeft = scrollLeft;
                scrollArea.scrollTop = scrollTop;
            };
            keep();
            requestAnimationFrame(keep);
            setTimeout(keep, 60);
            setTimeout(keep, 200);
        }

        this.updateHistoryButtons();
        this.updateStatus(t(doneKey));
        this.scheduleAutosave();
        
        return true;
    }
    
    updateHistoryButtons() {
        const undoButton = document.getElementById('btn-undo');
        const redoButton = document.getElementById('btn-redo');
        
        if (undoButton) undoButton.disabled = this.history.length === 0;
        if (redoButton) redoButton.disabled = this.redoHistory.length === 0;
    }
    
    // Alt со стрелкой вверх или вниз меняет длительность выделенного элемента
    changeSelectedDuration(direction) {
        const element = this.selectedElement();
        if (!element) return false;

        // Из файла длительность может прийти строкой, поэтому приводим к числу
        const index = DURATION_LADDER.indexOf(Number(element.duration));
        if (index === -1) return false;

        // direction 1 - длиннее, а лесенка начинается с самой длинной
        const next = index - direction;
        if (next < 0 || next >= DURATION_LADDER.length) {
            this.updateStatus(t('status.durationLimit'));
            return false;
        }

        const duration = DURATION_LADDER[next];
        this.pushHistory();
        this.setElementDuration(element, duration, { history: false });

        // Точки остаются как были: их ставят отдельно, кнопками в окошке
        this.updateStatus(t(element.dotted ? 'status.durationSetDotted' : 'status.durationSet',
            { name: this.durationLabel(duration) }));

        return true;
    }
    
    // Insert вставляет ноту перед выделенной, той же высоты, что предыдущая.
    // Выделение переходит на вставленную.
    insertNoteBefore() {
        const element = this.selectedElement();
        const index = element ? this.notes.indexOf(element) : this.notes.length;
        
        this.pushHistory();
        // Высоту берём у предыдущей ноты, если её нет - у следующей,
        // если и её нет - у C4
        const previous = index > 0 ? this.notes[index - 1] : null;
        const next = this.notes[index] || null;
        const source = (previous && !previous.isRest) ? previous
            : ((next && !next.isRest) ? next : null);
        
        const noteName = source ? (source.noteName || source.displayName) : 'C4';
        const noteInfo = this.getNoteInfoByName(noteName);
        if (!noteInfo || !noteInfo.positionId) return false;
        
        // Историю пишем только когда вставка точно состоится
        this.pushHistory();

        const noteId = this.addNote(noteInfo.positionId, noteName, index, { silent: true });
        if (!noteId) return false;
        
        const note = this.notes.find(n => n.id === noteId);
        if (!note) return false;
        
        // Длительность берём у соседа: вставляем в мелодию, а не в пустоту
        if (source) {
            note.duration = source.duration || 4;
            note.dotted = !!source.dotted;
        }
        
        this.relayout();
        this.selectNote(noteId);
        this.playNotePreview(note);
        this.updateStatus(t('status.noteInserted', { name: note.displayName }));
        this.scheduleAutosave();
        
        return true;
    }
    
    // Shift+Insert вставляет паузу перед выделенным элементом
    // Пауза при наборе встаёт ПОСЛЕ выделенной ноты: так мелодия
    // набирается слева направо. Без выделения - в конец мелодии
    insertRestAfter() {
        const element = this.selectedElement();
        const index = element
            ? this.notes.indexOf(element) + 1
            : this.notes.length;

        this.pushHistory();
        const restId = this.addRest(index, { silent: true });
        if (!restId) return false;

        this.relayout();
        this.selectNote(restId);
        this.updateStatus(t('status.restInserted'));
        this.scheduleAutosave();

        return true;
    }
    
    deleteSelectedNote() {
        const targets = this.selectedElements();
        if (!targets.length) return false;
        
        this.pushHistory();
        targets.forEach(note => {
            const index = this.notes.indexOf(note);
            if (index >= 0) {
                note.element.remove();
                this.notes.splice(index, 1);
            }
        });
        
        const count = targets.length;
        const first = targets[0];
        this.deselectNote();
        this.relayout();
        
        this.updateStatus(count > 1
            ? t('status.notesDeleted', { n: count })
            : (first.isRest ? t('status.restDeleted') : t('status.noteDeleted', { name: first.displayName })));
        this.scheduleAutosave();
        return true;
    }
    
    // === Операции над набором ===

    // Выбранные элементы в порядке мелодии
    selectedElements() {
        return this.notes.filter(note => this.isNoteSelected(note.id));
    }

    // Снимок элемента для буфера обмена
    elementSnapshot(note) {
        return {
            isRest: !!note.isRest,
            noteName: note.noteName,
            displayName: note.displayName,
            positionId: note.positionId,
            duration: note.duration,
            dotted: Playback.dotCount(note.dotted),
            currentVariant: note.currentVariant || 1
        };
    }

    // Смещение высоты у всего набора: у одной ноты работает как раньше
    changeSelectionPitch(direction) {
        const targets = this.selectedElements().filter(note => !note.isRest);
        if (targets.length <= 1) return this.changeSelectedNotePitch(direction);
        
        this.pushHistory();
        let moved = 0;
        targets.forEach(note => {
            const name = this.getNextNoteInSequence(this.nameInCurrentMode(note.noteName), direction);
            if (name === note.noteName) return;
            const info = this.getNoteInfoByName(name);
            const position = this.positions.find(p => p.id === info.positionId);
            if (!position) return;
            
            note.positionId = info.positionId;
            note.noteName = name;
            note.displayName = info.displayName;
            note.accidental = this.accidentalOf(info.displayName);
            note.fingeringBase = info.fingering ? info.fingering.replace(/_v\d+\.jpg$/, '') : null;
            note.hasFingering = info.hasFingering;
            note.variants = info.variants || 1;
            note.currentVariant = Math.min(note.currentVariant || 1, note.variants);
            note.fingering = note.fingeringBase ? `${note.fingeringBase}_v${note.currentVariant}.jpg` : null;
            note.y = position.y;
            note.stemUp = this.stemUpFor(note, position.y);
            note.element.style.top = position.y + 'px';
            note.element.setAttribute('data-stem', note.stemUp ? 'up' : 'down');
            note.element.setAttribute('data-position-id', info.positionId);
            this.syncHighFlag(note.element, position.y);
            const label = note.element.querySelector('.note-label');
            if (label) label.textContent = this.displayNoteName(info.displayName);
            this.refreshElement(note);
            moved++;
        });
        
        this.afterSelectionChange();
        this.relayout();
        this.updateStatus(t('status.pitchChangedMany', { n: moved }));
        this.scheduleAutosave();
        return moved > 0;
    }

    // Копировать выбранное
    copySelection() {
        const targets = this.selectedElements();
        if (!targets.length) return false;
        this.clipboard = targets.map(note => this.elementSnapshot(note));
        this.updateStatus(t('status.copied', { n: this.clipboard.length }));
        return true;
    }

    // Вырезать: копируем и удаляем
    cutSelection() {
        if (!this.copySelection()) return false;
        const count = this.clipboard.length;
        this.deleteSelectedNote();
        this.updateStatus(t('status.cut', { n: count }));
        return true;
    }

    // Вставить сразу после последнего выбранного, иначе в конец мелодии
    pasteClipboard() {
        if (!this.clipboard || !this.clipboard.length) {
            this.updateStatus(t('status.clipboardEmpty'));
            return false;
        }
        
        const selected = this.selectedElements();
        let insertAt = this.notes.length;
        if (selected.length) insertAt = this.notes.indexOf(selected[selected.length - 1]) + 1;
        
        this.pushHistory();
        // Вставка блока - один шаг отката: добавление ноты пишет историю само,
        // поэтому на время вставки запись приостанавливаем
        this.suspendHistory = true;
        const pastedIds = [];
        this.clipboard.forEach(snapshot => {
            let id;
            if (snapshot.isRest) {
                id = this.addRest(insertAt, { silent: true });
            } else {
                const info = this.getNoteInfoByName(snapshot.noteName);
                id = this.addNote(info.positionId, snapshot.noteName, insertAt, { silent: true });
            }
            if (id) pastedIds.push(id);
            const element = this.notes.find(n => n.id === id);
            if (element) {
                if (snapshot.duration) this.setElementDuration(element, snapshot.duration);
                if (snapshot.dotted) this.setElementDotted(element, snapshot.dotted);
                element.currentVariant = snapshot.currentVariant || 1;
            }
            insertAt++;
        });
        
        const pastedToEnd = insertAt >= this.notes.length;
        this.suspendHistory = false;
        this.relayout();

        // Вставленные ноты попадают под выделение - и видно, что вставилось,
        // и сразу можно продолжить работу с ними
        if (pastedIds.length) {
            this.clearSelectionMarks();
            pastedIds.forEach(id => this.setNoteSelected(id, true));
            this.selectedNoteId = pastedIds[pastedIds.length - 1];
            this.selectionAnchorId = pastedIds[0];
            this.afterSelectionChange();
        }
        // Вставляли в конец - показываем конец
        if (pastedToEnd) this.scrollToRight();

        this.updateStatus(t('status.pasted', { n: this.clipboard.length }));
        this.scheduleAutosave();
        return true;
    }

    // === Рисование лиг и триолей ===

    // Геометрия ноты внутри системы. Меряем сам нотный знак: у якоря есть
    // ещё подпись ноты и окошко длительности, из-за них центр уезжает
    noteBox(note, systemRect) {
        const el = note.element;
        const glyph = el.querySelector('svg, img, canvas, .note-glyph') || el;
        const rect = glyph.getBoundingClientRect();
        const left = rect.left - systemRect.left;
        const top = rect.top - systemRect.top;
        return {
            left: left,
            width: rect.width,
            height: rect.height,
            center: left + rect.width / 2,
            headY: top + rect.height / 2,
            top: top
        };
    }

    drawNotationCurves() {
        const systems = Array.from(document.querySelectorAll('.system'));
        if (!systems.length) return;

        // Какой ключ действует перед каждой нотой: смена ключа по ходу
        const keyAtNote = new Map();
        const keyChangeAt = new Map();
        let runningKey = this.keyFifths;
        this.notes.forEach(element => {
            if (typeof element.keyFifths === 'number') {
                runningKey = element.keyFifths;
                keyChangeAt.set(element.id, element.keyFifths);
            }
            keyAtNote.set(element.id, runningKey);
        });

        // Направление штилей в группах с рёбрами и сторона каждой
        // фразировочной лиги нужны до рисования: лига может переходить на
        // следующую строку, и её половины должны идти с одной стороны
        const applyBeamDirection = groupNotes => {
            let fileDirection = null;
            let farthest = null;
            groupNotes.forEach(note => {
                if (note.stem === 'up' || note.stem === 'down') fileDirection = note.stem;
                const distance = Math.abs(note.y - STAFF_MIDDLE_LINE_Y);
                if (!farthest || distance > farthest.distance) {
                    farthest = { distance: distance, up: note.y > STAFF_MIDDLE_LINE_Y };
                }
            });
            const groupUp = fileDirection ? fileDirection === 'up' : farthest.up;
            groupNotes.forEach(note => {
                const wanted = (note.stem === 'up' || note.stem === 'down')
                    ? note.stem === 'up' : groupUp;
                if (note.stemUp !== wanted) {
                    note.stemUp = wanted;
                    if (note.element) {
                        note.element.setAttribute('data-stem', wanted ? 'up' : 'down');
                    }
                }
            });
        };
        let globalBeam = null;
        this.notes.forEach(note => {
            if (note.isRest) return;
            const primary = (note.beams || []).filter(beam => beam.number === 1)[0];
            if (!primary) { globalBeam = null; return; }
            if (primary.value === 'begin') {
                if (globalBeam) applyBeamDirection(globalBeam);
                globalBeam = [note];
            } else if (primary.value === 'continue' && globalBeam) {
                globalBeam.push(note);
            } else if (primary.value === 'end' && globalBeam) {
                globalBeam.push(note);
                applyBeamDirection(globalBeam);
                globalBeam = null;
            } else if (primary.value !== 'continue' && primary.value !== 'end') {
                globalBeam = null;
            }
        });
        if (globalBeam) applyBeamDirection(globalBeam);

        // Сторона лиги и её высота на переносе строки: считаем по всем нотам
        // лиги, от начала до конца. Края препятствий - головки, штили с
        // рёбрами и артикуляции; половины на разных строках пойдут с одной
        // стороны и на краю строки сойдутся на высоте breakY
        const slurInfo = new Map();
        let slurOpen = null;
        this.notes.forEach((note, noteIndex) => {
            if (note.isRest) return;
            if (note.slurStart) slurOpen = { note: note, index: noteIndex };
            if (note.slurEnd && slurOpen) {
                if (slurOpen.note !== note) {
                    let upCount = 0;
                    let downCount = 0;
                    for (let i = slurOpen.index; i <= noteIndex; i++) {
                        const inner = this.notes[i];
                        if (inner.isRest) continue;
                        if (inner.stemUp) upCount++; else downCount++;
                    }
                    const above = downCount > upCount ||
                        (downCount === upCount && !slurOpen.note.stemUp);
                    const clearance = 6;
                    let extreme = above ? Infinity : -Infinity;
                    for (let i = slurOpen.index; i <= noteIndex; i++) {
                        const inner = this.notes[i];
                        if (inner.isRest) continue;
                        const rect = inner.element.closest('.system').getBoundingClientRect();
                        const edge = this.slurEdge(inner, rect, above);
                        extreme = above ? Math.min(extreme, edge) : Math.max(extreme, edge);
                    }
                    slurInfo.set(slurOpen.note.id, {
                        above: above,
                        breakY: extreme + (above ? -(clearance + 8) : (clearance + 8))
                    });
                }
                slurOpen = null;
            }
        });
        this.slurInfo = slurInfo;

        // Лига, начавшаяся в прошлой строке: дорисовываем её начало слева
        let carriedSlur = null;
        let carriedTie = null;
        // Вилка и глиссандо, начавшиеся в прошлой строке
        let carriedWedge = null;
        let carriedGliss = null;

        systems.forEach(system => {
            const old = system.querySelector('.notation-layer');
            if (old) old.remove();

            const notes = this.notes.filter(n => n.element && !n.isRest && system.contains(n.element));
            if (!notes.length) return;

            const systemRect = system.getBoundingClientRect();
            const shapes = [];
            let openWedge = null;

            // Рёбра: ноты с <beam> собираем в группы по главному ребру (номер 1).
            // У нот в группе флажков нет (glyphMarkup), штили подгоняем под
            // линию ребра, а наклон ребра - от первого штиля к последнему
            const beamGroups = [];
            let openBeam = null;
            notes.forEach(note => {
                const beams = note.beams || [];
                const primary = beams.filter(beam => beam.number === 1)[0];
                if (!primary) { openBeam = null; return; }
                if (primary.value === 'begin') {
                    if (openBeam) beamGroups.push(openBeam);
                    openBeam = { notes: [note] };
                } else if (primary.value === 'continue' && openBeam) {
                    openBeam.notes.push(note);
                } else if (primary.value === 'end' && openBeam) {
                    openBeam.notes.push(note);
                    beamGroups.push(openBeam);
                    openBeam = null;
                } else if (primary.value !== 'continue' && primary.value !== 'end') {
                    openBeam = null;
                }
            });
            if (openBeam && openBeam.notes.length >= 2) beamGroups.push(openBeam);

            beamGroups.forEach(group => {
                if (group.notes.length < 2) return;

                // Одно направление штилей на группу: файл главнее, иначе
                // смотрим на ноту, самую далёкую от середины стана
                let fileDirection = null;
                let farthest = null;
                group.notes.forEach(note => {
                    if (note.stem === 'up' || note.stem === 'down') fileDirection = note.stem;
                    const distance = Math.abs(note.y - STAFF_MIDDLE_LINE_Y);
                    if (!farthest || distance > farthest.distance) {
                        farthest = {
                            distance: distance,
                            up: note.y > STAFF_MIDDLE_LINE_Y
                        };
                    }
                });
                const groupUp = fileDirection ? fileDirection === 'up' : farthest.up;
                group.notes.forEach(note => {
                    const wanted = (note.stem === 'up' || note.stem === 'down')
                        ? note.stem === 'up' : groupUp;
                    if (note.stemUp !== wanted) {
                        note.stemUp = wanted;
                        if (note.element) {
                            note.element.setAttribute('data-stem', wanted ? 'up' : 'down');
                        }
                    }
                });

                const points = group.notes.map(note => {
                    const box = this.noteBox(note, systemRect);
                    const up = !!note.stemUp;
                    return {
                        note: note,
                        x: box.center + (up ? 7 : -7),
                        headY: box.headY,
                        up: up
                    };
                });
                const first = points[0];
                const last = points[points.length - 1];
                // Наклон ребра - от первого штиля к последнему, но не круче
                // 14 px на группу: иначе при скачке высоты средние штили
                // приходилось бы обрезать или тянуть до предела
                const NATURAL_STEM = 44;
                const naturalFrom = first.headY + (first.up ? -NATURAL_STEM : NATURAL_STEM);
                const naturalTo = last.headY + (first.up ? -NATURAL_STEM : NATURAL_STEM);
                const maxTilt = 14;
                const tilt = Math.max(-maxTilt, Math.min(maxTilt, naturalTo - naturalFrom));
                const slope = Math.abs(last.x - first.x) < 0.01 ? 0 : tilt / (last.x - first.x);
                // Линия ребра: самая дальняя от ребра нота получает обычный
                // штиль (44), остальные - не короче. Тогда ни один штиль не
                // обрывается до ребра и не вылезает за него
                const sameDirection = points.filter(point => point.up === first.up);
                const extremes = sameDirection.map(point => point.headY - slope * point.x);
                const base = first.up
                    ? Math.min.apply(null, extremes) - NATURAL_STEM
                    : Math.max.apply(null, extremes) + NATURAL_STEM;
                const beamAt = x => base + slope * x;

                // Штили дотягиваем (или укорачиваем) до линии ребра
                points.forEach(point => {
                    const length = point.up
                        ? point.headY - beamAt(point.x)
                        : beamAt(point.x) - point.headY;
                    const stemLength = Math.max(26, Math.round(length * 10) / 10);
                    const key = (point.up ? 'u' : 'd') + ':' + stemLength;
                    if (point.note.beamRenderKey !== key) {
                        point.note.beamStemLength = stemLength;
                        point.note.beamRenderKey = key;
                        this.refreshElement(point.note);
                    }
                });

                const direction = first.up ? 1 : -1;
                const drawBeam = (x1, x2, level) => {
                    if (Math.abs(x2 - x1) < 0.5) return;
                    const offset = (level - 1) * 7 * direction;
                    const y1 = beamAt(x1) + offset;
                    const y2 = beamAt(x2) + offset;
                    shapes.push('<line class="beam beam-level-' + level + '" x1="' + x1.toFixed(1) +
                        '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) +
                        '" stroke="#111111" stroke-width="4.6" stroke-linecap="butt"/>');
                };

                drawBeam(first.x, last.x, 1);

                let maxLevel = 1;
                group.notes.forEach(note => {
                    (note.beams || []).forEach(beam => {
                        if (beam.number > maxLevel) maxLevel = beam.number;
                    });
                });
                for (let level = 2; level <= maxLevel; level++) {
                    let run = null;
                    const flush = () => {
                        if (run && run.length >= 2) {
                            drawBeam(points[run[0]].x, points[run[run.length - 1]].x, level);
                        }
                        run = null;
                    };
                    group.notes.forEach((note, index) => {
                        const beam = (note.beams || []).filter(item => item.number === level)[0];
                        if (!beam) { flush(); return; }
                        if (beam.value === 'begin') {
                            flush();
                            run = [index];
                        } else if (beam.value === 'continue') {
                            if (run) run.push(index);
                        } else if (beam.value === 'end') {
                            if (run) { run.push(index); flush(); }
                        } else if (beam.value === 'forward hook' || beam.value === 'backward hook') {
                            // Крючок: короткий отрезок от штиля
                            const forward = beam.value === 'forward hook';
                            const stub = 13;
                            drawBeam(points[index].x, points[index].x + (forward ? stub : -stub), level);
                        }
                    });
                    flush();
                }
            });

            // Связующие лиги: между соседними нотами одной высоты
            notes.forEach((note, index) => {
                if (!note.tiedToNext) return;
                const next = notes[index + 1];
                if (!next || next.noteName !== note.noteName) return;
                shapes.push(this.tieArc(note, next, systemRect));
            });

            // Фразировочные лиги: от начала до конца
            let openSlur = null;
            notes.forEach(note => {
                if (note.slurStart) openSlur = note;
                if (note.slurEnd && openSlur) {
                    if (openSlur !== note) shapes.push(this.slurArc(openSlur, note, notes, systemRect));
                    openSlur = null;
                }
            });

            // Связующая из прошлой строки: половина дуги от левого края
            if (carriedTie && notes.length) {
                shapes.push(this.halfTie(carriedTie, notes[0], systemRect, 'left'));
                carriedTie = null;
            }

            // Лига из прошлой строки: половина дуги от левого края до её конца
            if (carriedSlur && notes[0]) {
                const endNote = notes.find(n => n.slurEnd) || notes[0];
                const endIndex = notes.indexOf(endNote);
                shapes.push(this.halfSlur(carriedSlur, endNote, systemRect, 'left',
                    notes.slice(0, endIndex + 1)));
                carriedSlur = null;
            }

            // Триоли и квинтоли: скобка с числом над группой
            let group = null;
            notes.forEach((note, index) => {
                const ratio = note.tuplet;
                if (ratio && (!group || group.actual !== ratio.actual)) {
                    group = { start: note, actual: ratio.actual };
                }
                const nextRatio = notes[index + 1] ? notes[index + 1].tuplet : null;
                if (group && (!nextRatio || nextRatio.actual !== group.actual)) {
                    shapes.push(this.tupletBracket(group.start, note, group.actual, systemRect));
                    group = null;
                }
            });

            // Связующая уходит на следующую строку: половина дуги до правого края
            const lastOfSystem = notes[notes.length - 1];
            if (lastOfSystem && lastOfSystem.tiedToNext) {
                const globalIndex = this.notes.indexOf(lastOfSystem);
                const globalNext = this.notes[globalIndex + 1];
                if (globalNext && !globalNext.isRest && globalNext.noteName === lastOfSystem.noteName &&
                    !system.contains(globalNext.element)) {
                    shapes.push(this.halfTie(lastOfSystem, lastOfSystem, systemRect, 'right'));
                    carriedTie = lastOfSystem;
                }
            }

            // Вольты: скобка с номером над концовкой
            let voltaFrom = null;
            notes.forEach((note, index) => {
                if (note.voltaStart) voltaFrom = { note: note, number: note.voltaStart };
                if (voltaFrom && note.voltaStop) {
                    shapes.push(this.voltaBracket(voltaFrom.note, note, voltaFrom.number, systemRect));
                    voltaFrom = null;
                } else if (voltaFrom && index === notes.length - 1) {
                    // Концовка без явного конца тянется до конца строки
                    shapes.push(this.voltaBracket(voltaFrom.note, note, voltaFrom.number, systemRect));
                    voltaFrom = null;
                }
            });

            // Лига не закрылась в этой строке: рисуем половину до правого края
            if (openSlur && notes.length) {
                shapes.push(this.halfSlur(openSlur, notes[notes.length - 1], systemRect, 'right',
                    notes.slice(notes.indexOf(openSlur))));
                carriedSlur = openSlur;
            }

            // Слой «как играть»: артикуляции, ферматы, дыхание, динамика,
            // вилки, слова, орнаменты, segno/coda и глиссандо. Знаки идут
            // поверх стана: аппликатуры под станом, им они не мешают
            const marks = [];
            const allElements = this.notes.filter(n => n.element && system.contains(n.element));

            if (carriedGliss && allElements.length) {
                marks.push(this.glissShape({ center: 8, headY: carriedGliss.headY }, this.noteBox(allElements[0], systemRect)));
                carriedGliss = null;
            }
            if (carriedWedge && allElements.length) {
                marks.push(this.wedgeShape(
                    { center: 8, headY: carriedWedge.headY },
                    this.noteBox(allElements[0], systemRect), carriedWedge.type));
                carriedWedge = null;
            }

            let openGliss = null;
            allElements.forEach(element => {
                const box = this.noteBox(element, systemRect);
                const x = box.center;
                const top = Math.min(STAFF_MAIN_TOP, box.headY - 16);

                if (element.articulations) {
                    element.articulations.forEach((name, order) => {
                        marks.push(this.articulationShape(name, x, top - 12 - order * 11));
                    });
                }
                if (element.ornaments) {
                    element.ornaments.forEach((name, order) => {
                        marks.push(this.ornamentShape(name, x, top - 32 - order * 14));
                    });
                }
                if (element.scoop) marks.push(this.scoopShape(box));
                if (element.fermata) marks.push(this.fermataShape(x, top - 22));
                if (element.breathMark) {
                    marks.push('<text class="breath-mark" x="' + x.toFixed(1) + '" y="' + (top - 30).toFixed(1) +
                        '" text-anchor="middle" font-size="18" font-weight="700" fill="#111">,</text>');
                }
                if (element.dynamics) {
                    marks.push('<text class="dynamic-mark" x="' + x.toFixed(1) + '" y="' + (STAFF_MAIN_BOTTOM + 28) +
                        '" text-anchor="middle" font-family="Georgia, serif" font-size="14" font-weight="700" font-style="italic" fill="#111">' +
                        this.performanceText(element.dynamics) + '</text>');
                }
                if (element.wedgeStart) openWedge = { start: box, type: element.wedgeStart };
                if (element.wedgeStop && openWedge) {
                    marks.push(this.wedgeShape(openWedge.start, box, openWedge.type));
                    openWedge = null;
                }
                if (element.words) {
                    element.words.forEach((word, order) => {
                        const below = word.placement === 'below';
                        const y = below
                            ? STAFF_MAIN_BOTTOM + 54 + order * 14
                            : top - 46 - order * 14;
                        marks.push('<text class="word-mark" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) +
                            '" font-family="Georgia, serif" font-size="13" font-style="italic" fill="#111">' +
                            this.escapeMarkup(word.text) + '</text>');
                    });
                }
                if (element.segnoMark || element.segnoSign) {
                    marks.push(this.segnoShape(x, top - 28));
                }
                if (element.codaMark || element.codaSign) {
                    marks.push(this.codaShape(x, top - 28));
                }
                if (element.glissStart) openGliss = box;
                if (element.glissStop && openGliss) {
                    marks.push(this.glissShape(openGliss, box));
                    openGliss = null;
                }
                if (this.isStyledBar(element) && !this.isRepeatBar(element)) {
                    marks.push(this.barStyleShape(element, element.barStyle));
                }
            });
            if (openWedge) {
                marks.push(this.wedgeShape(openWedge.start,
                    { center: (system.scrollWidth || system.offsetWidth || 1000) - 16, headY: openWedge.start.headY },
                    openWedge.type));
                carriedWedge = { headY: openWedge.start.headY, type: openWedge.type };
            }
            if (openGliss) carriedGliss = { headY: openGliss.headY };

            // Ключ строки: тот, что действует перед её первой нотой
            const firstOfSystem = this.notes.filter(n => n.element && system.contains(n.element))[0];
            const systemKey = firstOfSystem && keyAtNote.has(firstOfSystem.id)
                ? keyAtNote.get(firstOfSystem.id) : this.keyFifths;
            const keyShapes = this.drawKeySignature(systemKey);

            // Смена ключа внутри строки: знаки перед нотой, с которой он сменился
            allElements.forEach(element => {
                if (!keyChangeAt.has(element.id)) return;
                if (element === firstOfSystem) return;
                marks.push(this.drawKeySignatureAt(keyChangeAt.get(element.id),
                    this.noteBox(element, systemRect)));
            });

            // Линия 8va/8vb: над участком нот с одним сдвигом
            let octaveRun = null;
            allElements.forEach(element => {
                const shift = Number(element.octaveShift) || 0;
                if (shift && (!octaveRun || octaveRun.shift !== shift)) {
                    if (octaveRun) {
                        marks.push(this.octaveLine(octaveRun, octaveRun.lastBox || octaveRun.box));
                    }
                    const runBox = this.noteBox(element, systemRect);
                    octaveRun = { shift: shift, box: runBox, lastBox: runBox };
                } else if (shift && octaveRun) {
                    octaveRun.lastBox = this.noteBox(element, systemRect);
                } else if (!shift && octaveRun) {
                    marks.push(this.octaveLine(octaveRun, octaveRun.lastBox || octaveRun.box));
                    octaveRun = null;
                }
            });
            if (octaveRun) {
                marks.push(this.octaveLine(octaveRun,
                    this.noteBox(allElements[allElements.length - 1], systemRect)));
            }

            // Ключевые знаки есть всегда, когда тональность не до мажор
            if (!shapes.length && !keyShapes && !marks.length) return;

            const layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            const width = system.scrollWidth || system.offsetWidth || 1000;
            layer.setAttribute('class', 'notation-layer');
            layer.setAttribute('width', width);
            layer.setAttribute('height', 320);
            layer.setAttribute('viewBox', '0 0 ' + width + ' 320');
            layer.innerHTML = keyShapes + shapes.join('') + marks.join('');
            system.appendChild(layer);
        });
    }

    // Дуга лиги (фразировочной или связующей): залитая фигура, толще
    // в середине и сходящая на нет к концам. Внешняя дуга - как раньше
    // (контрольные точки c1y/c2y), внутренняя - та же дуга со сдвигом
    // к хорде. t0/t1 - толщина на концах: 0 - острие, thickness - полная
    // толщина (для половинок лиги на переносе строки). above - дуга
    // сверху нот (внешняя сторона вверх)
    arcMarkup(className, x1, y1, c1y, x2, y2, c2y, above, thickness, t0 = 0, t1 = 0) {
        const dir = above ? 1 : -1;
        const cx1 = x1 + (x2 - x1) / 3;
        const cx2 = x1 + 2 * (x2 - x1) / 3;
        // Сдвиг контрольных точек внутренней дуги: при острых концах
        // (t0 = t1 = 0) 4/3 даёт в середине толщину thickness; если один
        // край полный (t = thickness), 7/6 - иначе край не дотянет
        const k = (t0 > 0 || t1 > 0) ? thickness * 7 / 6 : thickness * 4 / 3;
        const inner1 = c1y + dir * k;
        const inner2 = c2y + dir * k;
        const iy1 = y1 + dir * t0;
        const iy2 = y2 + dir * t1;
        return '<path class="' + className + '" d="M ' + x1.toFixed(1) + ' ' + y1.toFixed(1) +
            ' C ' + cx1.toFixed(1) + ' ' + c1y.toFixed(1) + ', ' + cx2.toFixed(1) + ' ' + c2y.toFixed(1) + ', ' +
            x2.toFixed(1) + ' ' + y2.toFixed(1) +
            ' C ' + cx2.toFixed(1) + ' ' + inner2.toFixed(1) + ', ' + cx1.toFixed(1) + ' ' + inner1.toFixed(1) + ', ' +
            x1.toFixed(1) + ' ' + iy1.toFixed(1) + ' Z"/>';
    }

    tieArc(note, next, systemRect) {
        const a = this.noteBox(note, systemRect);
        const b = this.noteBox(next, systemRect);
        // Лига идёт с противоположной стороны от штиля, как принято в нотах
        const below = !!note.stemUp;
        const offset = below ? 11 : -11;
        const lift = below ? 7 : -7;
        const y1 = a.headY + offset;
        const y2 = b.headY + offset;
        // Концы дуги садим на края головок, а не в их середины
        const x1 = a.left + a.width * 0.62;
        const x2 = b.left + b.width * 0.38;
        // Связующая тоже сужается к концам: залитая фигура-серп
        return this.arcMarkup('tie', x1, y1, y1 + lift, x2, y2, y2 + lift,
            !below, 3.0);
    }

    // Край препятствия для лиги: головка, штиль с ребром, знак артикуляции.
    // above - лига сверху; для неё важен верхний край, для нижней - нижний.
    // skipArticulations - для концов лиги: они цепляются за головку (или
    // конец штиля вверх), а штрихи остаются под дугой у самой ноты
    slurEdge(note, systemRect, above, skipArticulations = false) {
        const box = this.noteBox(note, systemRect);
        const stemLength = note.beamStemLength || 44;
        let edge = above ? box.headY - 8 : box.headY + 8;
        if (above) {
            if (note.stemUp) edge = Math.min(edge, box.headY - stemLength - 3);
            if (!skipArticulations && note.articulations && note.articulations.length) {
                // Артикуляции рисуются над станом: точка, клин, черта
                const artTop = Math.min(STAFF_MAIN_TOP, box.headY - 16) - 12 -
                    (note.articulations.length - 1) * 11 - 6;
                edge = Math.min(edge, artTop);
            }
        } else if (!note.stemUp) {
            edge = Math.max(edge, box.headY + stemLength + 3);
        }
        return edge;
    }

    slurArc(from, to, notes, systemRect) {
        const a = this.noteBox(from, systemRect);
        const b = this.noteBox(to, systemRect);
        const between = notes.filter(n => {
            const box = this.noteBox(n, systemRect);
            return box.center > a.center && box.center < b.center;
        });
        const span = [from].concat(between, [to]);
        // Сторона лиги: напротив большинства штилей (при равенстве - напротив
        // штиля первой ноты). Так лига не идёт по штилям и рёбрам
        let upCount = 0;
        let downCount = 0;
        span.forEach(note => { if (note.stemUp) upCount++; else downCount++; });
        const info = this.slurInfo && this.slurInfo.get(from.id);
        const above = info ? info.above
            : (downCount > upCount || (downCount === upCount && !from.stemUp));
        const edges = span.map(note => this.slurEdge(note, systemRect, above));
        const clearance = 6;
        const extreme = above ? Math.min.apply(null, edges) : Math.max.apply(null, edges);
        // Концы лиги - у головок (или концов штилей вверх), штрихи - под
        // дугой: поэтому высота концов считается без артикуляций, а середина
        // (peak) - по всем препятствиям
        const yStart = this.slurEdge(from, systemRect, above, true) + (above ? -clearance : clearance);
        const yEnd = this.slurEdge(to, systemRect, above, true) + (above ? -clearance : clearance);
        const peak = extreme + (above ? -(clearance + 8) : (clearance + 8));
        const x1 = a.left + a.width * 0.5;
        const x2 = b.left + b.width * 0.5;
        return this.arcMarkup('slur', x1, yStart, peak, x2, yEnd, peak, above, 3.2);
    }

    // --- знаки «как играть» ---

    // Вид тактовой черты, который приложение рисует само (не обычной чертой)
    isStyledBar(element) {
        return !!element && ['light-heavy', 'heavy-heavy', 'light-light', 'heavy-light']
            .indexOf(element.barStyle) >= 0;
    }

    // Черта репризы: её уже рисует знак репризы, второй раз не надо
    isRepeatBar(element) {
        if (!element) return false;
        // Любой знак репризы сам рисует свою черту
        return !!(element.repeatEnd || element.repeatStart);
    }

    // Финальная (тонкая-толстая), двойная и обратная двойная тактовые черты
    barStyleShape(element, style) {
        const rightEdge = element.barStyleSide === 'left'
            ? element.x - this.slotWidth() / 2
            : element.x + this.slotWidth() / 2;
        const top = STAFF_MAIN_TOP;
        const height = STAFF_MAIN_BOTTOM - STAFF_MAIN_TOP;
        const line = (x, width) => '<line class="bar-style ' + style + '" x1="' + x.toFixed(1) +
            '" y1="' + top + '" x2="' + x.toFixed(1) + '" y2="' + (top + height) +
            '" stroke="#111111" stroke-width="' + width + '"/>';
        if (style === 'light-heavy' || style === 'heavy-heavy') {
            return line(rightEdge - 5, 1) + line(rightEdge, 4);
        }
        if (style === 'light-light') {
            return line(rightEdge - 5, 1) + line(rightEdge - 1, 1);
        }
        if (style === 'heavy-light') {
            return line(rightEdge - 5, 4) + line(rightEdge - 1, 1);
        }
        return '';
    }

    escapeMarkup(text) {
        return String(text === null || text === undefined ? '' : text)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    // Текст динамики: other:sff показываем как sff
    performanceText(raw) {
        const value = String(raw || '');
        return this.escapeMarkup(value.indexOf('other:') === 0 ? value.slice(6) : value);
    }

    // Артикуляция у ноты: точка, клин, черта, акцент, сильный акцент
    articulationShape(name, x, y) {
        const cx = x.toFixed(1);
        const cy = y.toFixed(1);
        if (name === 'staccato') {
            return '<circle class="articulation staccato" cx="' + cx + '" cy="' + cy + '" r="2.6" fill="#111"/>';
        }
        if (name === 'staccatissimo') {
            return '<path class="articulation staccatissimo" d="M ' + (x - 3).toFixed(1) + ' ' + (y - 5).toFixed(1) +
                ' L ' + (x + 3).toFixed(1) + ' ' + (y - 5).toFixed(1) + ' L ' + cx + ' ' + (y + 5).toFixed(1) +
                ' Z" fill="#111"/>';
        }
        if (name === 'tenuto') {
            return '<line class="articulation tenuto" x1="' + (x - 6).toFixed(1) + '" y1="' + cy +
                '" x2="' + (x + 6).toFixed(1) + '" y2="' + cy + '" stroke="#111" stroke-width="1.8"/>';
        }
        if (name === 'accent') {
            return '<path class="articulation accent" d="M ' + (x - 5).toFixed(1) + ' ' + (y - 5).toFixed(1) +
                ' L ' + (x + 6).toFixed(1) + ' ' + cy + ' L ' + (x - 5).toFixed(1) + ' ' + (y + 5).toFixed(1) +
                '" fill="none" stroke="#111" stroke-width="2"/>';
        }
        if (name === 'strong-accent') {
            // Маркато: вершина сверху (^); раньше рисовалось V
            return '<path class="articulation strong-accent" d="M ' + (x - 6).toFixed(1) + ' ' + (y + 5).toFixed(1) +
                ' L ' + cx + ' ' + (y - 5).toFixed(1) + ' L ' + (x + 6).toFixed(1) + ' ' + (y + 5).toFixed(1) +
                '" fill="none" stroke="#111" stroke-width="2"/>';
        }
        return '';
    }

    // Орнамент: трель, мордент, инвертированный мордент, группетто
    ornamentShape(name, x, y) {
        const cx = x.toFixed(1);
        const cy = y.toFixed(1);
        if (name === 'trill-mark') {
            return '<text class="ornament trill" x="' + (x - 8).toFixed(1) + '" y="' + (y + 4).toFixed(1) +
                '" font-family="Georgia, serif" font-size="15" font-style="italic" font-weight="700" fill="#111">tr</text>' +
                '<path class="ornament trill-wave" d="M ' + (x - 1).toFixed(1) + ' ' + (y + 6).toFixed(1) +
                ' q 3 -4 6 0 t 6 0 t 6 0" fill="none" stroke="#111" stroke-width="1.4"/>';
        }
        if (name === 'mordent' || name === 'inverted-mordent') {
            let path = '<path class="ornament ' + name + '" d="M ' + (x - 8).toFixed(1) + ' ' + (y + 3).toFixed(1) +
                ' L ' + (x - 4).toFixed(1) + ' ' + (y - 4).toFixed(1) + ' L ' + cx + ' ' + (y + 3).toFixed(1) +
                ' L ' + (x + 4).toFixed(1) + ' ' + (y - 4).toFixed(1) + ' L ' + (x + 8).toFixed(1) + ' ' + (y + 3).toFixed(1) +
                '" fill="none" stroke="#111" stroke-width="1.6"/>';
            if (name === 'inverted-mordent') {
                path += '<line x1="' + cx + '" y1="' + (y - 7).toFixed(1) + '" x2="' + cx +
                    '" y2="' + (y + 6).toFixed(1) + '" stroke="#111" stroke-width="1.4"/>';
            }
            return path;
        }
        if (name === 'turn') {
            return '<path class="ornament turn" d="M ' + (x - 9).toFixed(1) + ' ' + (y + 5).toFixed(1) +
                ' C ' + (x - 7).toFixed(1) + ' ' + (y - 6).toFixed(1) + ', ' + (x - 2).toFixed(1) + ' ' + (y - 6).toFixed(1) +
                ', ' + cx + ' ' + (y + 2).toFixed(1) + ' C ' + (x + 2).toFixed(1) + ' ' + (y + 9).toFixed(1) + ', ' +
                (x + 7).toFixed(1) + ' ' + (y + 8).toFixed(1) + ', ' + (x + 9).toFixed(1) + ' ' + (y - 3).toFixed(1) +
                '" fill="none" stroke="#111" stroke-width="1.6"/>';
        }
        return '';
    }

    // Scoop: короткий въезд в ноту снизу-слева
    scoopShape(box) {
        const x = box.center;
        const y = box.headY;
        return '<path class="scoop" d="M ' + (x - 26).toFixed(1) + ' ' + (y + 14).toFixed(1) +
            ' Q ' + (x - 18).toFixed(1) + ' ' + (y + 2).toFixed(1) + ', ' + (x - 8).toFixed(1) + ' ' + (y + 6).toFixed(1) +
            '" fill="none" stroke="#111" stroke-width="1.8" stroke-linecap="round"/>';
    }

    // Фермата: дуга с точкой
    fermataShape(x, y) {
        return '<path class="fermata" d="M ' + (x - 8).toFixed(1) + ' ' + y.toFixed(1) + ' A 8 8 0 0 1 ' +
            (x + 8).toFixed(1) + ' ' + y.toFixed(1) + '" fill="none" stroke="#111" stroke-width="2"/>' +
            '<circle class="fermata-dot" cx="' + x.toFixed(1) + '" cy="' + (y + 4).toFixed(1) + '" r="2.2" fill="#111"/>';
    }

    // Вилка crescendo/diminuendo: узкая у начала, широкая у конца (или наоборот)
    wedgeShape(fromBox, toBox, type) {
        const x1 = fromBox.center;
        const x2 = toBox.center;
        const y = STAFF_MAIN_BOTTOM + 42;
        const openStart = type === 'diminuendo' ? 6 : 1.5;
        const openEnd = type === 'diminuendo' ? 1.5 : 6;
        return '<path class="wedge ' + (type || '') + '" d="M ' + x1.toFixed(1) + ' ' + (y - openStart).toFixed(1) +
            ' L ' + x2.toFixed(1) + ' ' + (y - openEnd).toFixed(1) + ' L ' + x2.toFixed(1) + ' ' + (y + openEnd).toFixed(1) +
            ' L ' + x1.toFixed(1) + ' ' + (y + openStart).toFixed(1) + ' Z" fill="#111"/>';
    }

    // Глиссандо: волнистая линия от ноты к ноте
    glissShape(fromBox, toBox) {
        const x1 = fromBox.center;
        const y1 = fromBox.headY - 10;
        const x2 = toBox.center;
        const y2 = toBox.headY - 10;
        const steps = 8;
        let d = 'M ' + x1.toFixed(1) + ' ' + y1.toFixed(1);
        for (let i = 1; i <= steps; i++) {
            const t = i / steps;
            const px = x1 + (x2 - x1) * t;
            const py = y1 + (y2 - y1) * t + (i % 2 ? -5 : 5);
            d += ' L ' + px.toFixed(1) + ' ' + py.toFixed(1);
        }
        return '<path class="glissando" d="' + d + '" fill="none" stroke="#111" stroke-width="1.6"/>';
    }

    // Segno и coda: знаки перехода
    segnoShape(x, y) {
        return '<text class="segno" x="' + x.toFixed(1) + '" y="' + (y + 8).toFixed(1) + '" text-anchor="middle" ' +
            'font-family="Segoe UI Symbol, Georgia, serif" font-size="24" fill="#111">\uD834\uDD0B</text>';
    }

    codaShape(x, y) {
        return '<text class="coda" x="' + x.toFixed(1) + '" y="' + (y + 8).toFixed(1) + '" text-anchor="middle" ' +
            'font-family="Segoe UI Symbol, Georgia, serif" font-size="24" fill="#111">\uD834\uDD0C</text>';
    }

    // Ключевые знаки: рисуем их между ключом и первой нотой.
    // Порядок и высоты знаков на скрипичном ключе заданы стандартом
    // Ключевые знаки: startX - откуда начинать (у ключа или перед нотой)
    drawKeySignatureAt(fifths, box) {
        const count = Math.min(7, Math.abs(Number(fifths) || 0));
        if (!count) return '';
        const startX = box.center - 30 - count * 8;
        return this.drawKeySignature(fifths, startX);
    }

    // Линия 8va/8vb: текст над (или под) участком и пунктир до конца
    octaveLine(run, toBox) {
        const shift = run.shift;
        const above = shift > 0;
        const label = Math.abs(shift) >= 24 ? (above ? '15ma' : '15mb') : (above ? '8va' : '8vb');
        const x1 = run.box.center;
        const x2 = Math.max(x1 + 24, toBox.center);
        const y = above ? STAFF_MAIN_TOP - 30 : STAFF_MAIN_BOTTOM + 34;
        const labelY = above ? y - 6 : y + 14;
        return '<text class="octave-shift" x="' + x1.toFixed(1) + '" y="' + labelY.toFixed(1) +
            '" font-family="Georgia, serif" font-size="13" font-style="italic" font-weight="700" fill="#111">' +
            label + '</text>' +
            '<line class="octave-shift-line" x1="' + (x1 + 26).toFixed(1) + '" y1="' + y.toFixed(1) +
            '" x2="' + x2.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="#111" stroke-width="1.3" ' +
            'stroke-dasharray="4 3"/>';
    }

    drawKeySignature(fifths, startX) {
        const count = Math.min(7, Math.abs(Number(fifths) || 0));
        if (!count) return '';

        const sharp = Number(fifths) > 0;
        // Диезы идут фа-до-соль-ре-ля-ми-си, бемоли наоборот
        const sharpRows = [90, 120, 80, 110, 140, 100, 130];
        const flatRows = [130, 100, 140, 110, 150, 120, 160];
        const rows = sharp ? sharpRows : flatRows;
        const firstX = typeof startX === 'number' ? startX : STAFF_CLEF_INK_RIGHT;

        let shapes = '';
        for (let i = 0; i < count; i++) {
            const x = firstX + i * STAFF_KEY_STEP;
            const y = rows[i];
            shapes += '<text class="key-sign" x="' + x + '" y="' + (y + 7) + '">' +
                (sharp ? '\u266F' : '\u266D') + '</text>';
        }
        return shapes;
    }

    // Вольта: скобка с номером концовки над нотами
    voltaBracket(from, to, number, systemRect) {
        const a = this.noteBox(from, systemRect);
        const b = this.noteBox(to, systemRect);
        const y = Math.min(a.headY, b.headY) - 46;
        const x1 = a.left + a.width * 0.2;
        const x2 = b.left + b.width * 0.8;
        return '<path class="volta-bracket" d="M ' + x1.toFixed(1) + ' ' + (y + 8).toFixed(1) +
            ' L ' + x1.toFixed(1) + ' ' + y.toFixed(1) + ' L ' + x2.toFixed(1) + ' ' + y.toFixed(1) +
            ' L ' + x2.toFixed(1) + ' ' + (y + 8).toFixed(1) + '"/>' +
            '<text class="volta-number" x="' + (x1 + 6).toFixed(1) + '" y="' + (y - 5).toFixed(1) + '">' +
            number + '</text>';
    }

    // Половина связующей лиги до края строки
    halfTie(note, other, systemRect, side) {
        const a = this.noteBox(note, systemRect);
        const b = this.noteBox(other, systemRect);
        const below = !!note.stemUp;
        const offset = below ? 11 : -11;
        const lift = below ? 7 : -7;
        const y = a.headY + offset;
        const x1 = side === 'right' ? (a.left + a.width * 0.62) : 8;
        const x2 = side === 'right' ? (systemRect.width - 8) : (b.left + b.width * 0.38);
        // Полная толщина - на краю строки, острие - на ноте
        const t0 = side === 'right' ? 0 : 3.0;
        const t1 = side === 'right' ? 3.0 : 0;
        return this.arcMarkup('tie', x1, y, y + lift, x2, y, y + lift,
            !below, 3.0, t0, t1);
    }

    // Половина фразировочной лиги до края строки: так лига переходит
    // на следующую строку, как в нотных редакторах. span - ноты отрезка
    // лиги в этой строке: по ним и сторона, и обход штилей
    halfSlur(from, to, systemRect, side, span) {
        const covered = (span && span.length) ? span : [from, to];
        // Сторона и высота на переносе - от целой лиги (см. slurInfo)
        const info = this.slurInfo && this.slurInfo.get(from.id);
        let upCount = 0;
        let downCount = 0;
        covered.forEach(note => { if (note.stemUp) upCount++; else downCount++; });
        const above = info ? info.above
            : (downCount > upCount || (downCount === upCount && !from.stemUp));
        const edges = covered.map(note => this.slurEdge(note, systemRect, above));
        const clearance = 6;
        const extreme = above ? Math.min.apply(null, edges) : Math.max.apply(null, edges);
        const peak = info ? info.breakY
            : extreme + (above ? -(clearance + 8) : (clearance + 8));
        const a = this.noteBox(side === 'right' ? from : covered[0], systemRect);
        const b = this.noteBox(side === 'right' ? covered[covered.length - 1] : to, systemRect);
        const x1 = side === 'right' ? (a.left + a.width * 0.5) : 6;
        const x2 = side === 'right' ? (systemRect.width - 6) : (b.left + b.width * 0.5);
        // На краю строки обе половины сходятся на высоте peak; конец у ноты
        // цепляется за головку (или штиль вверх), а не за артикуляцию
        const yStart = side === 'right'
            ? this.slurEdge(covered[0], systemRect, above, true) + (above ? -clearance : clearance)
            : peak;
        const yEnd = side === 'right'
            ? peak
            : this.slurEdge(covered[covered.length - 1], systemRect, above, true) +
                (above ? -clearance : clearance);
        // На ноте - острие, на краю строки - полная толщина: две половины
        // лиги сходятся на переносе без утоньшения
        const t0 = side === 'right' ? 0 : 3.2;
        const t1 = side === 'right' ? 3.2 : 0;
        return this.arcMarkup('slur', x1, yStart, peak, x2, yEnd, peak,
            above, 3.2, t0, t1);
    }

    tupletBracket(from, to, actual, systemRect) {
        const a = this.noteBox(from, systemRect);
        const b = this.noteBox(to, systemRect);
        const above = !from.stemUp;
        const y = above ? Math.min(a.headY, b.headY) - 32 : Math.max(a.headY, b.headY) + 32;
        const x1 = a.left + a.width * 0.35;
        const x2 = b.left + b.width * 0.65;
        const tick = above ? 6 : -6;
        return '<path class="tuplet-bracket" d="M ' + x1.toFixed(1) + ' ' + (y + tick).toFixed(1) +
            ' L ' + x1.toFixed(1) + ' ' + y.toFixed(1) + ' L ' + x2.toFixed(1) + ' ' + y.toFixed(1) +
            ' L ' + x2.toFixed(1) + ' ' + (y + tick).toFixed(1) + '"/>' +
            '<text class="tuplet-number" x="' + ((x1 + x2) / 2).toFixed(1) + '" y="' +
            (y + (above ? -5 : 14)).toFixed(1) + '">' + actual + '</text>';
    }

    clearAllNotes() {
        // Новый файл - счётчик «все вверх/вниз» начинается заново
        this.allTransposeShift = 0;

        // Транспозиция относилась к прежней партии: у новой будет своя
        this.fileTranspose = 0;
        this.fileMeters = [];

        // Круги тоже считаем заново: мелодии прежней больше нет
        this.loopCount = 0;
        this.loopCounterVisible = false;
        this.updateLoopCounter();

        // Сопровождение прежнего файла играть не должно: ни нот, ни настроек,
        // ни сдвига. Без этого после «Очистить всё» фоном звучал старый файл
        this.accompaniment = [];
        this.accompanimentSettings = {};
        this.accompanimentShift = 0;
        const accShiftField = document.getElementById('accompaniment-shift');
        if (accShiftField) accShiftField.value = '0';
        if (this.melodyPlayer) this.melodyPlayer.setAccompanimentTranspose(0);
        if (typeof this.renderAccompanimentPanel === 'function') this.renderAccompanimentPanel();
        this.notes.forEach(note => {
            note.element.remove();
        });
        this.notes = [];
        this.clearNotationMarks();
        this.deselectNote();
        this.relayout();
        
        this.updateStatus(t('status.allCleared'));
        this.scheduleAutosave();
    }
    
    // Ключевые знаки после транспонирования. Сдвиг на полутон - это семь
    // шагов по кругу квинт: D-dur (2 диеза) вверх на полутон даёт E-dur
    // (4 диеза), а ре-диез-мажор (9) записывается как ми-бемоль-мажор (-3)
    transposedKeyFifths(direction) {
        const step = Number(direction) || 0;
        if (!step) return this.keyFifths;

        let fifths = (Number(this.keyFifths) || 0) + 7 * step;

        // Держимся диапазона семи знаков
        while (fifths > 7) fifths -= 12;
        while (fifths < -7) fifths += 12;

        // Из двух равноправных записей берём ту, что совпадает с режимом
        // альтераций: в диезах ключ с диезами, в бемолях - с бемолями
        if (this.displayMode === 'flats') {
            if (fifths > 0 && fifths - 12 >= -7) fifths -= 12;
        } else if (fifths < 0 && fifths + 12 <= 7) {
            fifths += 12;
        }

        return fifths;
    }

    transposeAllNotes(direction) {
        // «Все вверх» и «Все вниз» двигают и сопровождение: оно должно ехать
        // вместе с мелодией. Сдвиг инструмента к нему не применяется
        this.allTransposeShift += Number(direction) || 0;

        // Вместе с нотами едет и тональность: иначе у нот другой ключ,
        // а знаки при ключе остаются прежними
        this.keyFifths = this.transposedKeyFifths(direction);
        this.applyAccompanimentShift();
        if (this.notes.length === 0) {
            this.updateStatus(t('status.noNotesToTranspose'));
            return false;
        }
        
        this.pushHistory();
        
        let changedCount = 0;
        const selectedNoteId = this.selectedNoteId;
        
        // Снимаем выделение, чтобы избежать конфликтов
        this.deselectNote();
        
        // Транспонируем все ноты (паузы не трогаем)
        this.notes.forEach(note => {
            if (note.isRest) return;
            
            // Получаем следующую ноту в последовательности
            const newNoteName = this.getNextNoteInSequence(this.nameInCurrentMode(note.noteName), direction);
            
            if (newNoteName === note.noteName) {
                return; // Невозможно изменить высоту ноты (достигнут предел диапазона)
            }
            
            // Получаем информацию о новой ноте
            const newNoteInfo = this.getNoteInfoByName(newNoteName);
            
            // Находим позицию для новой ноты
            const newPosition = this.positions.find(p => p.id === newNoteInfo.positionId);
            if (!newPosition) {
                return;
            }
            
            // Обновляем ноту
            note.positionId = newNoteInfo.positionId;
            note.noteName = newNoteName;
            note.displayName = newNoteInfo.displayName;
            note.accidental = this.accidentalOf(newNoteInfo.displayName);
            note.fingering = newNoteInfo.fingering;
            note.fingeringBase = newNoteInfo.fingering ? newNoteInfo.fingering.replace(/_v\d+\.jpg$/, '') : null;
            note.hasFingering = newNoteInfo.hasFingering;
            note.variants = newNoteInfo.variants || 1;
            // Выбранный вариант сохраняем, если он есть у новой ноты
            note.currentVariant = Math.min(note.currentVariant || 1, note.variants);
            if (note.fingeringBase) {
                note.fingering = `${note.fingeringBase}_v${note.currentVariant}.jpg`;
            }
            note.y = newPosition.y;
            note.stemUp = this.stemUpFor(note, newPosition.y);
            
            // Обновляем отображение
            note.element.style.top = newPosition.y + 'px';
        this.syncHighFlag(note.element, newPosition.y);
            note.element.setAttribute('data-stem', note.stemUp ? 'up' : 'down');
            note.element.setAttribute('data-position-id', newNoteInfo.positionId);
            const label = note.element.querySelector('.note-label');
            if (label) label.textContent = this.displayNoteName(newNoteInfo.displayName);
            this.refreshElement(note);
            
            changedCount++;
        });
        
        // Восстанавливаем выделение, если была выделена нота
        if (selectedNoteId && this.notes.find(n => n.id === selectedNoteId)) {
            this.selectNote(selectedNoteId);
        }
        
        // Обновляем аппликатуры
        this.updateAllFingerings();
        
        // Ключевые знаки рисуются слоем поверх стана (drawNotationCurves).
        // Перерисовываем сразу: сама по себе раскладка не запускается, и
        // знаки остались бы от прежней тональности
        this.renderNotationMarks();
        this.drawNotationCurves();
        this.refreshAccidentals();

        this.updateStatus(t('status.transposed', { n: changedCount }));
        this.scheduleAutosave();
        return changedCount > 0;
    }
    
    updateFingering(note) {
        // Обновляем все аппликатуры для всех нот
        this.updateAllFingerings();
        
        // Выделяем карточку текущей ноты
        const cards = document.querySelectorAll('.fingering-card');
        cards.forEach(card => {
            card.classList.remove('selected');
            if (card.getAttribute('data-note-id') === note.id) {
                card.classList.add('selected');
            }
        });
    }
    
    // Переключение варианта аппликатуры
    changeFingeringVariant(direction) {
        if (!this.selectedNoteId) {
            this.updateStatus(t('staff.noSelection'));
            return false;
        }
        
        const note = this.notes.find(n => n.id === this.selectedNoteId);
        if (!note) return false;
        
        if (note.isRest) {
            this.updateStatus(t('status.restNoFingering'));
            return false;
        }
        
        if (!note.hasFingering || note.variants <= 1) {
            this.updateStatus(t('status.noVariants'));
            return false;
        }
        
        // Вычисляем новый вариант
        let newVariant = note.currentVariant + direction;
        
        // Проверяем границы
        if (newVariant < 1) newVariant = note.variants;
        if (newVariant > note.variants) newVariant = 1;
        
        if (newVariant === note.currentVariant) {
            return false;
        }
        
        // Обновляем текущий вариант
        note.currentVariant = newVariant;
        
        // Обновляем имя файла аппликатуры с учетом варианта
        // Заменяем _v1 на _v2, _v3 и т.д.
        if (note.fingeringBase) {
            note.fingering = `${note.fingeringBase}_v${newVariant}.jpg`;
        }
        
        // Тот же выбор переносим на все ноты с такой же аппликатурой: одна и та
        // же высота должна играться одинаково. Такие шаги для отката не храним -
        // это настройка показа, а не правка мелодии.
        const twins = this.notes.filter(other =>
            other !== note && !other.isRest && other.fingeringBase === note.fingeringBase);
        
        let updated = 0;
        twins.forEach(other => {
            const variant = Math.min(newVariant, other.variants || 1);
            if (other.currentVariant === variant) return;
            
            other.currentVariant = variant;
            other.fingering = `${other.fingeringBase}_v${variant}.jpg`;
            updated++;
        });
        
        // Обновляем отображение
        this.updateFingering(note);
        
        if (updated > 0) {
            this.updateStatus(t('status.variantChangedMany', {
                current: newVariant, total: note.variants, count: updated + 1
            }));
        } else {
            this.updateStatus(t('status.variantChanged', { current: newVariant, total: note.variants }));
        }
        
        this.scheduleAutosave();
        return true;
    }
    
    // Размеры переключателя вариантов. Кнопки обязаны влезать в карточку
    // при любой ширине картинки, вплоть до минимальных 50px.
    variantControlMetrics() {
        const size = this.imageSize;
        const button = size < 70 ? 16 : (size < 120 ? 20 : 24);
        const gap = size < 70 ? 2 : (size < 120 ? 6 : 10);
        const panelHeight = size < 70 ? 20 : 30;
        const fontSize = size < 70 ? 9 : (size < 120 ? 11 : 12);
        
        // 2 кнопки + 2 промежутка + место под надпись вида "1/4"
        const neededWithCounter = button * 2 + gap * 2 + fontSize * 2.4;
        return {
            button: button,
            gap: gap,
            panelHeight: panelHeight,
            fontSize: fontSize,
            showCounter: neededWithCounter <= size
        };
    }
    
    updateAllFingerings() {
        // Карточки всегда строятся по текущим настройкам: загруженные
        // ноты и добавленные следом не должны расходиться
        this.recomputeFingerings();
        // Каждая строка наполняется своими карточками
        this.fingeringContainers.forEach(row => { row.innerHTML = ''; });
        
        if (this.notes.length === 0) {
            this.showNoFingeringsPlaceholder();
            this.updateStaffTail();
            return;
        }
        
        let fingeringCount = 0;
        
        this.notes.forEach(note => {
            const container = this.fingeringContainers[note.system || 0] || this.fingeringContainers[0];
            if (!container) return;
            
            // Напротив паузы аппликатуры нет, но место сохраняем - иначе сдвинется выравнивание
            if (note.isRest) {
                const spacer = document.createElement('div');
                spacer.className = 'fingering-spacer';
                spacer.setAttribute('data-note-id', note.id);
                spacer.style.boxSizing = 'border-box';
                spacer.style.width = this.slotWidth() + 'px';
                spacer.style.margin = '0px';
                spacer.style.padding = '0px';
                spacer.style.height = this.cardHeight() + 'px';
                container.appendChild(spacer);
                return;
            }
            
            // Создаем карточку аппликатуры напрямую без дополнительных оберток
            const card = document.createElement('div');
            card.className = 'fingering-card fade-in';
            if (note.id === this.selectedNoteId) {
                card.classList.add('selected');
            }
            card.setAttribute('data-note-id', note.id);
            // Внешняя ширина карточки ровно равна шагу ноты. Задаём её целиком,
            // через border-box и с нулевыми отступами: любого из этих слагаемых
            // достаточно, чтобы шаг карточек разошёлся с шагом нот,
            // а расхождение копится от первой ноты к последней.
            card.style.boxSizing = 'border-box';
            card.style.width = this.slotWidth() + 'px';
            card.style.margin = '0px';
            card.style.padding = '0px';
            // Высота зависит от наличия вариантов: 200px для одной аппликатуры,
            // 230px для нескольких. На бумаге карточка мельче, а панель
            // вариантов не печатается, поэтому высота идёт от её ширины
            const cardHeight = this.printLayout
                ? this.cardHeight() + 'px'
                : (note.hasFingering && note.variants > 1 ? '230px' : '200px');
            card.style.height = cardHeight;
            card.style.display = 'flex';
            card.style.flexDirection = 'column';
            card.style.alignItems = 'center';
            card.style.justifyContent = 'flex-start';
            card.style.borderRadius = '0'; // Убираем скругления для плотного прилегания
            card.style.overflow = 'hidden';
            card.style.background = 'white';
            card.style.cursor = 'pointer';
            card.style.transition = 'all 0.2s';
            card.style.margin = '0'; // Убираем маржины
            card.style.padding = '0'; // Убираем паддинги
            
            if (note.hasFingering) {
                // Создаем контейнер для изображения
                const imgContainer = document.createElement('div');
                imgContainer.style.width = '100%';
                imgContainer.style.height = '100%'; // Занимаем всю высоту карточки
                imgContainer.style.overflow = 'hidden';
                imgContainer.style.display = 'flex';
                imgContainer.style.alignItems = 'center';
                imgContainer.style.justifyContent = 'center';
                
                const img = document.createElement('img');
                img.className = 'fingering-image';
                // Декодируем вне главного потока: синхронное декодирование
                // большой картинки в момент подсветки давало рывки
                img.decoding = 'async';
                // Путь берём из кэша, если он доступен; иначе - напрямую из папки
                img.src = this.imageUrl(note.fingering);
                img.alt = t('card.imageAlt', { name: note.displayName });
                img.style.width = '100%';
                img.style.height = '100%';
                img.style.objectFit = 'contain';
                img.style.display = 'block';
                img.style.margin = '0';
                img.style.padding = '0';
                
                imgContainer.appendChild(img);
                card.appendChild(imgContainer);
                fingeringCount++;
                
                // Добавляем панель управления вариантами, если есть несколько вариантов
                if (note.variants > 1) {
                    const metrics = this.variantControlMetrics();
                    
                    const controlsPanel = document.createElement('div');
                    controlsPanel.className = 'fingering-controls';
                    controlsPanel.style.width = '100%';
                    controlsPanel.style.height = metrics.panelHeight + 'px';
                    controlsPanel.style.display = 'flex';
                    controlsPanel.style.alignItems = 'center';
                    controlsPanel.style.justifyContent = 'center';
                    controlsPanel.style.gap = metrics.gap + 'px';
                    controlsPanel.style.background = '#f8f9fa';
                    controlsPanel.style.borderTop = '1px solid #e2e8f0';
                    controlsPanel.style.fontSize = metrics.fontSize + 'px';
                    controlsPanel.style.color = '#4a5568';
                    controlsPanel.style.padding = '0';
                    controlsPanel.style.overflow = 'hidden';
                    
                    // Кнопка "влево"
                    const prevBtn = document.createElement('button');
                    prevBtn.innerHTML = '&larr;';
                    prevBtn.style.background = 'none';
                    prevBtn.style.border = '1px solid #cbd5e0';
                    prevBtn.style.borderRadius = '3px';
                    prevBtn.style.width = metrics.button + 'px';
                    prevBtn.style.height = metrics.button + 'px';
                    prevBtn.style.flex = '0 0 auto';
                    prevBtn.style.cursor = 'pointer';
                    prevBtn.style.fontSize = (metrics.fontSize + 2) + 'px';
                    prevBtn.style.lineHeight = '1';
                    prevBtn.style.padding = '0';
                    prevBtn.style.color = '#000000';
                    prevBtn.style.fontWeight = 'bold';
                    prevBtn.style.webkitTextStroke = '0.4px #000000';
                    prevBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        if (note.id === this.selectedNoteId) {
                            this.changeFingeringVariant(-1);
                        } else {
                            // Если нота не выделена, сначала выделяем ее
                            this.selectNote(note.id);
                            // Затем меняем вариант
                            setTimeout(() => this.changeFingeringVariant(-1), 10);
                        }
                    });
                    
                    // Номер варианта
                    const variantText = document.createElement('span');
                    variantText.textContent = `${note.currentVariant}/${note.variants}`;
                    variantText.style.fontWeight = 'bold';
                    variantText.style.flex = '0 0 auto';
                    
                    // Кнопка "вправо"
                    const nextBtn = document.createElement('button');
                    nextBtn.innerHTML = '&rarr;';
                    nextBtn.style.background = 'none';
                    nextBtn.style.border = '1px solid #cbd5e0';
                    nextBtn.style.borderRadius = '3px';
                    nextBtn.style.width = metrics.button + 'px';
                    nextBtn.style.height = metrics.button + 'px';
                    nextBtn.style.flex = '0 0 auto';
                    nextBtn.style.cursor = 'pointer';
                    nextBtn.style.fontSize = (metrics.fontSize + 2) + 'px';
                    nextBtn.style.lineHeight = '1';
                    nextBtn.style.padding = '0';
                    nextBtn.style.color = '#000000';
                    nextBtn.style.fontWeight = 'bold';
                    nextBtn.style.webkitTextStroke = '0.4px #000000';
                    nextBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        if (note.id === this.selectedNoteId) {
                            this.changeFingeringVariant(1);
                        } else {
                            // Если нота не выделена, сначала выделяем ее
                            this.selectNote(note.id);
                            // Затем меняем вариант
                            setTimeout(() => this.changeFingeringVariant(1), 10);
                        }
                    });
                    
                    controlsPanel.appendChild(prevBtn);
                    // Номер варианта убираем на самых узких карточках, чтобы кнопки влезли
                    if (metrics.showCounter) controlsPanel.appendChild(variantText);
                    controlsPanel.appendChild(nextBtn);
                    card.appendChild(controlsPanel);
                }
            } else {
                card.style.background = '#f8f9fa';
                card.style.display = 'flex';
                card.style.alignItems = 'center';
                card.style.justifyContent = 'center';
                card.innerHTML = `<div style="text-align: center; color: #a0aec0; font-size: 12px; padding: 0; margin: 0;">${t('card.noFingering')}</div>`;
            }
            
            container.appendChild(card);
            
            // Добавляем обработчик клика для выбора ноты
            card.addEventListener('click', () => {
                this.selectNote(note.id);
                this.playNotePreview(note);
            });
        });
        
        const countNode = document.getElementById('fingering-count');
        if (countNode) countNode.textContent = t('cards.count', { n: fingeringCount });
        
        this.renderMeasureDividers();
        this.updateStaffTail();
    }
    
    // Запас под последней строкой, кратный её высоте: чтобы последнюю строку
    // можно было подтянуть наверх и читать её на удобной высоте.
    // Добавляем только когда мелодия и так не помещается целиком.
    updateStaffTail() {
        const tail = this.staffTail;
        if (!tail) return;
        
        tail.style.height = '0px';
        
        const area = document.querySelector('.scrollable-area');
        if (!area || this.staffContainers.length < 2) return;
        
        const lastStaff = this.staffContainers[this.staffContainers.length - 1];
        const lastSystem = lastStaff ? lastStaff.closest('.system') : null;
        const step = lastSystem ? lastSystem.offsetHeight : 0;
        if (!step) return;
        
        if (this.container.scrollHeight <= area.clientHeight + 1) return;
        
        const need = Math.max(step, area.clientHeight - step);
        tail.style.height = (Math.ceil(need / step) * step) + 'px';
    }
    
    // Границы тактов продолжаются в ряду аппликатур. Координату берём у самой
    // карточки, а не считаем от ноты: тогда черта всегда стоит на её краю,
    // как бы браузер ни разложил карточки.
    renderMeasureDividers() {
        const marks = this.computeBarLines();
        
        this.notes.forEach(element => {
            if (!marks.has(element.id)) return;
            
            const row = this.fingeringContainers[element.system || 0];
            if (!row) return;
            
            const card = row.querySelector('.fingering-card[data-note-id="' + element.id + '"], ' +
                '.fingering-spacer[data-note-id="' + element.id + '"]');
            if (!card) return;
            
            const divider = document.createElement('div');
            divider.className = 'measure-divider';
            divider.style.left = (card.offsetLeft + card.offsetWidth) + 'px';
            row.appendChild(divider);
        });
    }
    
    showNoFingeringsPlaceholder() {
        const container = this.fingeringContainers[0];
        if (!container) return;
        
        container.innerHTML = '';
        
        const placeholder = document.createElement('div');
        placeholder.className = 'fingering-placeholder fade-in';
        
        const icon = document.createElement('div');
        icon.className = 'placeholder-icon';
        icon.innerHTML = '<i class="fas fa-music"></i>';
        
        const text = document.createElement('div');
        text.className = 'placeholder-text';
        text.textContent = t('cards.placeholderText');
        
        placeholder.appendChild(icon);
        placeholder.appendChild(text);
        container.appendChild(placeholder);
        
        const countNode = document.getElementById('fingering-count');
        if (countNode) countNode.textContent = t('cards.none');
    }
    
    showNoFingeringPlaceholder(noteName) {
        const container = this.fingeringContainers[0];
        if (!container) return;
        
        container.innerHTML = '';
        
        const placeholder = document.createElement('div');
        placeholder.className = 'fingering-placeholder fade-in';
        
        const icon = document.createElement('div');
        icon.className = 'placeholder-icon';
        icon.innerHTML = '<i class="fas fa-times-circle"></i>';
        
        const text = document.createElement('div');
        text.className = 'placeholder-text';
        text.textContent = t('cards.noFingeringFor', { name: noteName });
        
        placeholder.appendChild(icon);
        placeholder.appendChild(text);
        container.appendChild(placeholder);
        
        const countNode = document.getElementById('fingering-count');
        if (countNode) countNode.textContent = t('cards.none');
    }
    
    clearFingering() {
        this.updateAllFingerings();
    }
    
    updateImageSize(newSize) {
        this.imageSize = newSize;
        
        const value = document.getElementById('image-size-value');
        if (value) value.textContent = newSize + 'px';
        
        // Размер карточек и раскладка строк пересчитываются заново
        this.relayout();
    }
    
    // Раскладка мелодии по строкам: системы, координаты, черты и аппликатуры.
    // Разбивка на строки описана в computeSystems.
    updateNotePositions() {
        // Место под ключ и знаки при ключе - до расчёта строк: от него
        // зависит и ширина строки, и положение первой ноты
        this.updateClefZone();

        // Масштаб строки считаем до раскладки: от него зависит, сколько
        // нот помещается в строку на этом экране
        this.systemScaleValue = this.systemScale();
        
        // Ширина строки зависит от того, появилась ли вертикальная прокрутка,
        // а прокрутка - от числа строк. Поэтому считаем раскладку, пока она
        // не установится: иначе карточки сжимаются и расходятся с чертами.
        let systems = this.computeSystems();
        this.syncSystems(systems.length);
        
        for (let pass = 0; pass < 5; pass++) {
            const next = this.computeSystems();
            const changed = next.length !== systems.length;
            systems = next;
            if (!changed) break;
            this.syncSystems(systems.length);
        }
        
        this.applySystemScale();
        
        const slot = this.slotWidth();
        
        systems.forEach((system, systemIndex) => {

        const staff = this.staffContainers[systemIndex];
            if (!staff) return;
            
            system.forEach((element, position) => {
                element.system = systemIndex;
                element.lastInSystem = position === system.length - 1;
                // Предпоследняя нота строки: по ней начинаем подъём, чтобы
                // новая строка встала на место до последней ноты текущей

                element.x = STAFF_CLEF_WIDTH + slot / 2 + position * slot;
                element.element.style.left = element.x + 'px';
                element.element.style.top = element.y + 'px';
                
                if (element.element.parentElement !== staff) {
                    staff.appendChild(element.element);
                }
            });
        });
        
        // Ряд аппликатур выравниваем по той же зоне ключа: тональность могла
        // смениться, и ряд уехал бы от нот
        this.fingeringContainers.forEach(row => {
            row.style.paddingLeft = STAFF_CLEF_WIDTH + 'px';
        });

        this.applyStaffMetrics();
        
        // Черты и знаки репризы привязаны к координатам, поэтому перерисовываем их
        this.renderNotationMarks();
    }
    
    // Что занимает элемент по вертикали: окошко длительности сверху, подпись снизу
    elementExtent(element) {
        if (element.isRest) return { top: 58, bottom: 22 };
        return element.stemUp ? { top: 78, bottom: 30 } : { top: 42, bottom: 68 };
    }
    
    // Стан подгоняется под фактическое содержимое мелодии: иначе сверху
    // и между станом и аппликатурами остаются пустые полосы.
    systemMetrics() {
        let top = STAFF_TOP_LEDGER;
        let bottom = STAFF_BOTTOM_LEDGER;
        
        this.notes.forEach(element => {
            const extent = this.elementExtent(element);
            if (element.y - extent.top < top) top = element.y - extent.top;
            if (element.y + extent.bottom > bottom) bottom = element.y + extent.bottom;
        });
        
        const rawOffset = Math.ceil(top) - 6; // 6px поля сверху
        const offset = Math.max(0, rawOffset);
        const height = Math.max(140, Math.ceil(bottom - offset + 8));
        // rawOffset нужен бумаге: там ноты выше стана не обрезаются,
        // и стан можно сдвинуть вниз (отрицательное смещение)
        return { offset: offset, height: height, rawOffset: rawOffset };
    }
    
    applyStaffMetrics() {
        const metrics = this.systemMetrics();

        // На бумаге стан стоит у верха блока. Сверху оставляем столько,
        // сколько просят сами ноты (высокие ноты и их штили), снизу -
        // ровно три линейки: на экране запасы больше (окошко длительности
        // и подписи), на бумаге они только растягивают страницу
        // Верх ограничиваем: иначе одна высокая нота растягивает блок и
        // на страницу перестаёт влезать четвёртая строка
        const rawPrintOffset = metrics.rawOffset === undefined ? metrics.offset : metrics.rawOffset;
        const printOffset = Math.max(rawPrintOffset, -PRINT_STAFF_MAX_TOP);
        const offset = this.printLayout ? printOffset : metrics.offset;
        const printHeight = Math.max(140, STAFF_MAIN_BOTTOM - printOffset + PRINT_STAFF_BOTTOM_GAP);
        const height = this.printLayout ? printHeight : metrics.height;

        this.staffContainers.forEach(staff => {
            const wrapper = staff.parentElement;
            if (wrapper) wrapper.style.height = height + 'px';
            // Сдвигаем стан не transform-ом (он делает стан отдельным слоем
            // наложения, и подписи нот не могут подняться выше рёбер),
            // а обычным относительным смещением
            staff.style.top = (-offset) + 'px';
        });
    }
    
    
    updateNoteNamesVisibility(show) {
        this.showNoteNames = show;
        
        this.notes.forEach(note => {
            if (note.isRest) return;
            
            const existing = note.element.querySelector('.note-label');
            if (show && !existing) {
                note.element.insertAdjacentHTML('beforeend', `<div class="note-label">${this.displayNoteName(note.displayName)}</div>`);
                this.syncNoteLabel(note);
            } else if (!show && existing) {
                existing.remove();
            }
        });
    }
    
    // Получение следующей ноты в последовательности (вверх или вниз)
    getNextNoteInSequence(currentNoteName, direction = 1) {
        // direction: 1 = вверх, -1 = вниз
        
        // Определяем последовательность в зависимости от стратегии
        const sequence = this.getNoteSequence();
        
        // Находим индекс текущей ноты в последовательности
        const currentIndex = sequence.indexOf(currentNoteName);
        
        if (currentIndex === -1) {
            console.error('Нота не найдена в последовательности:', currentNoteName);
            return currentNoteName;
        }
        
        // Вычисляем новый индекс
        let newIndex = currentIndex + direction;
        
        // Проверяем границы
        if (newIndex < 0) newIndex = 0;
        if (newIndex >= sequence.length) newIndex = sequence.length - 1;
        
        return sequence[newIndex];
    }
    
    // Получение последовательности нот в зависимости от стратегии
    getNoteSequence() {
        if (this.displayMode === 'sharps') {
            // Последовательность с диезами
            return [
                'C2', 'C#2', 'D2', 'D#2', 'E2', 'F2', 'F#2', 'G2', 'G#2', 'A2', 'A#2', 'B2',
                'C3', 'C#3', 'D3', 'D#3', 'E3', 'F3', 'F#3', 'G3', 'G#3', 'A3', 'A#3', 'B3',
                'C4', 'C#4', 'D4', 'D#4', 'E4', 'F4', 'F#4', 'G4', 'G#4', 'A4', 'A#4', 'B4',
                'C5', 'C#5', 'D5', 'D#5', 'E5', 'F5', 'F#5', 'G5', 'G#5', 'A5',
            'A#5', 'B5', 'C6', 'C#6', 'D6', 'D#6', 'E6', 'F6', 'F#6'
            ];
        } else {
            // Последовательность с бемолями
            return [
                'C2', 'Db2', 'D2', 'Eb2', 'E2', 'F2', 'Gb2', 'G2', 'Ab2', 'A2', 'Bb2', 'B2',
                'C3', 'Db3', 'D3', 'Eb3', 'E3', 'F3', 'Gb3', 'G3', 'Ab3', 'A3', 'Bb3', 'B3',
                'C4', 'Db4', 'D4', 'Eb4', 'E4', 'F4', 'Gb4', 'G4', 'Ab4', 'A4', 'Bb4', 'B4',
                'C5', 'Db5', 'D5', 'Eb5', 'E5', 'F5', 'Gb5', 'G5', 'Ab5', 'A5',
            'Bb5', 'B5', 'C6', 'Db6', 'D6', 'Eb6', 'E6', 'F6', 'Gb6'
            ];
        }
    }
    
    // Получение информации о ноте по имени (упрощенная версия на основе JSON)
    getNoteInfoByName(noteName) {
        // Упрощенное сопоставление на основе данных из JSON.
        // Карта строится один раз: она же используется для списка файлов аппликатур.
        const noteMap = this._noteMap || (this._noteMap = {
            'C2': { positionId: 1, displayName: 'C2', hasFingering: false, fingering: null, variants: 1 },
            'C#2': { positionId: 1, displayName: 'C#2', hasFingering: false, fingering: null, variants: 1 },
            'Cb2': { positionId: 1, displayName: 'Cb2', hasFingering: false, fingering: null, variants: 1 },
            'D2': { positionId: 2, displayName: 'D2', hasFingering: false, fingering: null, variants: 1 },
            'D#2': { positionId: 2, displayName: 'D#2', hasFingering: false, fingering: null, variants: 1 },
            'Db2': { positionId: 2, displayName: 'Db2', hasFingering: false, fingering: null, variants: 1 },
            'E2': { positionId: 3, displayName: 'E2', hasFingering: false, fingering: null, variants: 1 },
            'Eb2': { positionId: 3, displayName: 'Eb2', hasFingering: false, fingering: null, variants: 1 },
            'F2': { positionId: 4, displayName: 'F2', hasFingering: false, fingering: null, variants: 1 },
            'F#2': { positionId: 4, displayName: 'F#2', hasFingering: false, fingering: null, variants: 1 },
            'G2': { positionId: 5, displayName: 'G2', hasFingering: false, fingering: null, variants: 1 },
            'G#2': { positionId: 5, displayName: 'G#2', hasFingering: false, fingering: null, variants: 1 },
            'Gb2': { positionId: 5, displayName: 'Gb2', hasFingering: false, fingering: null, variants: 1 },
            'A2': { positionId: 6, displayName: 'A2', hasFingering: false, fingering: null, variants: 1 },
            'A#2': { positionId: 6, displayName: 'A#2', hasFingering: false, fingering: null, variants: 1 },
            'Ab2': { positionId: 6, displayName: 'Ab2', hasFingering: false, fingering: null, variants: 1 },
            'B2': { positionId: 7, displayName: 'B2', hasFingering: false, fingering: null, variants: 1 },
            'Bb2': { positionId: 7, displayName: 'Bb2', hasFingering: false, fingering: null, variants: 1 },
            'C3': { positionId: 8, displayName: 'C3', hasFingering: false, fingering: null, variants: 1 },
            'C#3': { positionId: 8, displayName: 'C#3', hasFingering: false, fingering: null, variants: 1 },
            'Cb3': { positionId: 8, displayName: 'Cb3', hasFingering: false, fingering: null, variants: 1 },
            'D3': { positionId: 9, displayName: 'D3', hasFingering: false, fingering: null, variants: 1 },
            'D#3': { positionId: 9, displayName: 'D#3', hasFingering: false, fingering: null, variants: 1 },
            'Db3': { positionId: 9, displayName: 'Db3', hasFingering: false, fingering: null, variants: 1 },
            'E3': { positionId: 10, displayName: 'E3', hasFingering: false, fingering: null, variants: 1 },
            'Eb3': { positionId: 10, displayName: 'Eb3', hasFingering: false, fingering: null, variants: 1 },
            'F3': { positionId: 11, displayName: 'F3', hasFingering: false, fingering: null, variants: 1 },
            'F#3': { positionId: 11, displayName: 'F#3', hasFingering: false, fingering: null, variants: 1 },
            'G3': { positionId: 12, displayName: 'G3', hasFingering: false, fingering: null, variants: 1 },
            'G#3': { positionId: 12, displayName: 'G#3', hasFingering: false, fingering: null, variants: 1 },
            'Gb3': { positionId: 12, displayName: 'Gb3', hasFingering: false, fingering: null, variants: 1 },
            'A3': { positionId: 13, displayName: 'A3', hasFingering: true, fingering: '057_A3_v1.jpg', variants: 1 },
            'A#3': { positionId: 13, displayName: 'A#3', hasFingering: true, fingering: '058_A#3_Bb3_v1.jpg', variants: 1 },
            'Ab3': { positionId: 13, displayName: 'Ab3', hasFingering: false, fingering: null, variants: 1 },
            'B3': { positionId: 14, displayName: 'B3', hasFingering: true, fingering: '059_B3_v1.jpg', variants: 1 },
            'Bb3': { positionId: 14, displayName: 'Bb3', hasFingering: true, fingering: '058_A#3_Bb3_v1.jpg', variants: 1 },
            'C4': { positionId: 15, displayName: 'C4', hasFingering: true, fingering: '060_C4_v1.jpg', variants: 1 },
            'C#4': { positionId: 15, displayName: 'C#4', hasFingering: true, fingering: '061_C#4_Db4_v1.jpg', variants: 1 },
            'Cb4': { positionId: 15, displayName: 'Cb4', hasFingering: false, fingering: null, variants: 1 },
            'D4': { positionId: 16, displayName: 'D4', hasFingering: true, fingering: '062_D4_v1.jpg', variants: 1 },
            'D#4': { positionId: 16, displayName: 'D#4', hasFingering: true, fingering: '063_D#4_Eb4_v1.jpg', variants: 1 },
            'Db4': { positionId: 16, displayName: 'Db4', hasFingering: true, fingering: '061_C#4_Db4_v1.jpg', variants: 1 },
            'E4': { positionId: 17, displayName: 'E4', hasFingering: true, fingering: '064_E4_v1.jpg', variants: 1 },
            'Eb4': { positionId: 17, displayName: 'Eb4', hasFingering: true, fingering: '063_D#4_Eb4_v1.jpg', variants: 1 },
            'F4': { positionId: 18, displayName: 'F4', hasFingering: true, fingering: '065_F4_v1.jpg', variants: 1 },
            'F#4': { positionId: 18, displayName: 'F#4', hasFingering: true, fingering: '066_F#4_Gb4_v1.jpg', variants: 1 },
            'G4': { positionId: 19, displayName: 'G4', hasFingering: true, fingering: '067_G4_v1.jpg', variants: 1 },
            'G#4': { positionId: 19, displayName: 'G#4', hasFingering: true, fingering: '068_G#4_Ab4_v1.jpg', variants: 1 },
            'Gb4': { positionId: 19, displayName: 'Gb4', hasFingering: true, fingering: '066_F#4_Gb4_v1.jpg', variants: 1 },
            'A4': { positionId: 20, displayName: 'A4', hasFingering: true, fingering: '069_A4_v1.jpg', variants: 1 },
            'A#4': { positionId: 20, displayName: 'A#4', hasFingering: true, fingering: '070_A#4_Bb4_v1.jpg', variants: 4 },
            'Ab4': { positionId: 20, displayName: 'Ab4', hasFingering: true, fingering: '068_G#4_Ab4_v1.jpg', variants: 1 },
            'B4': { positionId: 21, displayName: 'B4', hasFingering: true, fingering: '071_B4_v1.jpg', variants: 1 },
            'Bb4': { positionId: 21, displayName: 'Bb4', hasFingering: true, fingering: '070_A#4_Bb4_v1.jpg', variants: 4 },
            'C5': { positionId: 22, displayName: 'C5', hasFingering: true, fingering: '072_C5_v1.jpg', variants: 2 },
            'C#5': { positionId: 22, displayName: 'C#5', hasFingering: true, fingering: '073_C#5_Db5_v1.jpg', variants: 1 },
            'Cb5': { positionId: 22, displayName: 'Cb5', hasFingering: false, fingering: null, variants: 1 },
            'D5': { positionId: 23, displayName: 'D5', hasFingering: true, fingering: '074_D5_v1.jpg', variants: 1 },
            'D#5': { positionId: 23, displayName: 'D#5', hasFingering: true, fingering: '075_D#5_Eb5_v1.jpg', variants: 1 },
            'Db5': { positionId: 23, displayName: 'Db5', hasFingering: true, fingering: '073_C#5_Db5_v1.jpg', variants: 1 },
            'E5': { positionId: 24, displayName: 'E5', hasFingering: true, fingering: '076_E5_v1.jpg', variants: 1 },
            'Eb5': { positionId: 24, displayName: 'Eb5', hasFingering: true, fingering: '075_D#5_Eb5_v1.jpg', variants: 1 },
            'F5': { positionId: 25, displayName: 'F5', hasFingering: true, fingering: '077_F5_v1.jpg', variants: 1 },
            'F#5': { positionId: 25, displayName: 'F#5', hasFingering: true, fingering: '078_F#5_Gb5_v1.jpg', variants: 1 },
            'G5': { positionId: 26, displayName: 'G5', hasFingering: true, fingering: '079_G5_v1.jpg', variants: 1 },
            'G#5': { positionId: 26, displayName: 'G#5', hasFingering: true, fingering: '080_G#5_Ab5_v1.jpg', variants: 1 },
            'Gb5': { positionId: 26, displayName: 'Gb5', hasFingering: true, fingering: '078_F#5_Gb5_v1.jpg', variants: 1 },
            'A5': { positionId: 27, displayName: 'A5', hasFingering: true, fingering: '081_A5_v1.jpg', variants: 1 },
            'A#5': { positionId: 27, displayName: 'A#5', hasFingering: true, fingering: '082_A#5_Bb5_v1.jpg', variants: 4 },
            'Ab5': { positionId: 27, displayName: 'Ab5', hasFingering: true, fingering: '080_G#5_Ab5_v1.jpg', variants: 1 },
            'B5': { positionId: 28, displayName: 'B5', hasFingering: true, fingering: '083_B5_v1.jpg', variants: 1 },
            'B#5': { positionId: 28, displayName: 'B#5', hasFingering: false, fingering: null, variants: 1 },
            'Bb5': { positionId: 28, displayName: 'Bb5', hasFingering: true, fingering: '082_A#5_Bb5_v1.jpg', variants: 4 },
            'C6': { positionId: 29, displayName: 'C6', hasFingering: true, fingering: '084_C6_v1.jpg', variants: 2 },
            'C#6': { positionId: 29, displayName: 'C#6', hasFingering: true, fingering: '085_C#6_Db6_v1.jpg', variants: 1 },
            'Cb6': { positionId: 29, displayName: 'Cb6', hasFingering: false, fingering: null, variants: 1 },
            'D6': { positionId: 30, displayName: 'D6', hasFingering: true, fingering: '086_D6_v1.jpg', variants: 1 },
            'D#6': { positionId: 30, displayName: 'D#6', hasFingering: true, fingering: '087_D#6_Eb6_v1.jpg', variants: 1 },
            'Db6': { positionId: 30, displayName: 'Db6', hasFingering: false, fingering: null, variants: 1 },
            'E6': { positionId: 31, displayName: 'E6', hasFingering: true, fingering: '088_E6_v1.jpg', variants: 2 },
            'E#6': { positionId: 31, displayName: 'E#6', hasFingering: false, fingering: null, variants: 1 },
            'Eb6': { positionId: 31, displayName: 'Eb6', hasFingering: true, fingering: '087_D#6_Eb6_v1.jpg', variants: 1 },
            'F6': { positionId: 32, displayName: 'F6', hasFingering: true, fingering: '089_F6_v1.jpg', variants: 2 },
            'F#6': { positionId: 32, displayName: 'F#6', hasFingering: true, fingering: '090_F#6_Gb6_v1.jpg', variants: 1 },
            'Fb6': { positionId: 32, displayName: 'Fb6', hasFingering: false, fingering: null, variants: 1 }
        });

        // Аппликатура зависит от высоты, а не от написания: C#6 и Db6 звучат
        // одинаково, значит и палец тот же. В таблице файлов аппликатура
        // записана только под одним из написаний, поэтому раскладываем её
        // по двойникам и добираем недостающие написания (например Gb6)
        if (!this._enharmonicsReady) {
            this._enharmonicsReady = true;
            this.prepareEnharmonicNotes();
        }

        const direct = noteMap[noteName];
        if (direct) return direct;

        // Двойной знак: F##4 звучит как G4, но стоит на линии фа. Позицию
        // берём по букве, аппликатуру и звук - по энгармонической ноте
        const double = /^([A-G])(##|bb)(-?\d+)$/.exec(String(noteName || ''));
        if (double) {
            const letters = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
            const alter = double[2] === '##' ? 2 : -2;
            const octave = Number(double[3]);
            const sameLine = noteMap[double[1] + double[2].charAt(0) + octave] ||
                noteMap[double[1] + octave] || null;
            const midi = (octave + 1) * 12 + letters[double[1]] + alter;
            const sharpNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
            const soundName = sharpNames[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
            const sound = noteMap[soundName] || null;
            return {
                positionId: sameLine ? sameLine.positionId : 1,
                displayName: noteName,
                hasFingering: !!(sound && sound.hasFingering),
                fingering: sound ? sound.fingering : null,
                variants: sound ? (sound.variants || 1) : 1
            };
        }

        // Написание, которого нет в таблице: E#5, B#4, Fb5, Gb6... Позицию
        // берём по той же букве и октаве (E#5 звучит как F5, но стоит на
        // линии ми), а если такой позиции нет (Gb6 выше F6) - по звучащей
        // ноте. Раньше такие ноты падали на запасную позицию 1 (C2, самый низ),
        // поэтому E#5 из «Краковяка» оказывался под всеми линейками
        const single = /^([A-G])(#|b)?(-?\d+)$/.exec(String(noteName || ''));
        if (single) {
            const letters = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
            const octave = Number(single[3]);
            const alter = single[2] === '#' ? 1 : (single[2] === 'b' ? -1 : 0);
            const sameLine = noteMap[single[1] + (single[2] || '') + octave] ||
                noteMap[single[1] + octave] || null;
            if (sameLine) {
                return {
                    positionId: sameLine.positionId,
                    displayName: noteName,
                    hasFingering: false,
                    fingering: null,
                    variants: 1
                };
            }
            const midi = (octave + 1) * 12 + letters[single[1]] + alter;
            const sharpNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
            const soundName = sharpNames[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
            const sound = noteMap[soundName] || null;
            return {
                positionId: sound ? sound.positionId : 1,
                displayName: noteName,
                hasFingering: false,
                fingering: null,
                variants: 1
            };
        }

        return { positionId: 1, displayName: noteName, hasFingering: false, fingering: null, variants: 1 };
    }
    
    // Обычные энгармонические пары: C#/Db, D#/Eb, F#/Gb, G#/Ab, A#/Bb.
    // Редкие написания (B#5, Cb4, E#6, Fb6) и новые имена не трогаем:
    // в таблице аппликатур их намеренно нет
    prepareEnharmonicNotes() {
        const map = this._noteMap;
        if (!map) return;

        const pairs = [
            ['C#', 'Db'],
            ['D#', 'Eb'],
            ['F#', 'Gb'],
            ['G#', 'Ab'],
            ['A#', 'Bb']
        ];

        pairs.forEach(pair => {
            for (let octave = 1; octave <= 7; octave++) {
                const sharp = map[pair[0] + octave];
                const flat = map[pair[1] + octave];
                if (!sharp || !flat) continue;

                const source = (sharp.hasFingering && sharp.fingering) ? sharp
                    : ((flat.hasFingering && flat.fingering) ? flat : null);
                if (!source) continue;

                [sharp, flat].forEach(info => {
                    if (info.hasFingering && info.fingering) return;
                    info.hasFingering = true;
                    info.fingering = source.fingering;
                    info.variants = source.variants || 1;
                });
            }
        });
    }

    // === Тактовые черты, размер такта и реприза ===
    
    // Длительность элемента в четвертях
    elementBeats(element) {
        return Playback.beatsOf(element);
    }
    
    // Длина такта в четвертях: 4/4 -> 4, 6/8 -> 3
    measureBeats() {
        const parts = String(this.timeSignature || DEFAULT_TIME_SIGNATURE).split('/');
        const numerator = parseInt(parts[0], 10) || 4;
        const denominator = parseInt(parts[1], 10) || 4;
        return numerator * (4 / denominator);
    }
    
    // Какие элементы закрываются тактовой чертой. В автоматическом режиме черта
    // встаёт после элемента, на котором сумма длительностей доходит до границы
    // такта или переходит её. Знак конца репризы сам является тактовой чертой.
    // Затакт из файла: первая тактовая черта файла стоит раньше полного
    // такта, и следующая отстоит ровно на такт. Только тогда это затакт,
    // а не просто недописанный один такт. У ручных мелодий флагов файла нет
    pickupBeats() {
        const measure = this.measureBeats();
        let scanned = 0;
        let firstEnd = null;
        let secondEnd = null;
        for (let i = 0; i < this.notes.length; i++) {
            scanned += this.elementBeats(this.notes[i]);
            if (!this.notes[i].hasBarLine) continue;
            if (firstEnd === null) firstEnd = scanned;
            else if (secondEnd === null) { secondEnd = scanned; break; }
        }
        if (firstEnd === null || secondEnd === null) return 0;
        if (!(firstEnd > 0) || firstEnd >= measure - 0.01) return 0;
        if (Math.abs((secondEnd - firstEnd) - measure) > 0.01) return 0;
        return firstEnd;
    }

    computeBarLines() {
        const marks = new Map(); // id элемента -> 'barline' | 'repeat-end'
        const measure = this.measureBeats();
        let total = 0;
        
        if (this.barLineMode === 'auto') {
            // Затакт: отсчёт тактов начинаем с первой черты файла, иначе
            // весь ритм съезжает на длину затакта. Если затакта нет -
            // как раньше, границы кратны размеру
            const pickup = this.pickupBeats();
            let nextBoundary = pickup > 0 ? pickup : measure;

            this.notes.forEach(element => {
                const start = total;
                total += this.elementBeats(element);

                // Граница такта попала внутрь длительности ноты.
                // Отсчёт от конца затакта: сам затакт - не полный такт
                element.crossesBoundary =
                    Math.floor((total - pickup - 1e-6) / measure) >
                    Math.floor((start - pickup + 1e-6) / measure);

                if (total >= nextBoundary - 1e-6) {
                    marks.set(element.id, 'barline');
                    while (nextBoundary <= total + 1e-6) {
                        nextBoundary += measure;
                    }
                }
            });

            // Такты считаем после затакта: сам затакт тактом не считаем
            const body = total - pickup;
            const complete = Math.floor((body + 1e-6) / measure);
            const tailStart = pickup + complete * measure;
            const hasTail = total - tailStart > 1e-6;

            // Пустой такт в конце не считаем: если последняя нота просто
            // тянется через границу, нот в последнем такте нет
            let tailHasNote = false;
            if (hasTail) {
                let start = 0;
                this.notes.forEach(element => {
                    if (start >= tailStart - 1e-6) tailHasNote = true;
                    start += this.elementBeats(element);
                });
            }

            this.measureCount = total > 0 ? complete + (hasTail && tailHasNote ? 1 : 0) : 0;
        } else {
            this.notes.forEach(element => {
                element.crossesBoundary = false;
                if (element.hasBarLine) marks.set(element.id, 'barline');
            });
            // Если черта стоит на последней ноте, лишнего такта в конце нет:
            // так бывает в файлах, где черта есть и в конце пьесы
            const lastElement = this.notes[this.notes.length - 1];
            const lastHasBar = lastElement ? !!lastElement.hasBarLine : false;
            this.measureCount = this.notes.length
                ? marks.size + (lastHasBar ? 0 : 1)
                : 0;
        }
        
        this.notes.forEach(element => {
            if (element.repeatEnd) {
                marks.set(element.id, 'repeat-end');
            }
        });
        
        return marks;
    }
    
    clearNotationMarks() {
        this.notationMarks.forEach(node => node.remove());
        this.notationMarks = [];
    }
    
    // Перерисовка черт и знаков репризы. Всё вычисляется из состояния заново,
    // поэтому любое изменение даёт согласованную картинку.
    renderNotationMarks() {
        this.clearNotationMarks();
        
        const marks = this.computeBarLines();
        const slot = this.slotWidth();
        const height = STAFF_MAIN_BOTTOM - STAFF_MAIN_TOP;
        
        // Точки, занятые знаками репризы: знак сам содержит тактовую черту
        const repeatStarts = new Set();
        const repeatEnds = new Set();
        this.notes.forEach(element => {
            if (element.repeatStart) repeatStarts.add(Math.round(element.x - slot / 2));
            if (element.repeatEnd) repeatEnds.add(Math.round(element.x + slot / 2));
        });
        
        this.notes.forEach(element => {
            element.element.classList.toggle('crosses-boundary', !!element.crossesBoundary);
            
            // Поясняем оранжевую подсветку: нота звучит через границу такта
            if (element.crossesBoundary) {
                element.element.setAttribute('title', t('note.crossesBoundary'));
            } else {
                element.element.removeAttribute('title');
            }
            
            const mark = marks.get(element.id);
            const rightEdge = element.x + slot / 2;
            
            if (mark === 'repeat-end') {
                this.notationMarks.push(this.createRepeatSign(element, 'end', rightEdge, height));
            } else if (mark === 'barline' && !repeatStarts.has(Math.round(rightEdge)) &&
                !this.isStyledBar(element)) {
                this.notationMarks.push(this.createBarLine(element, rightEdge));
            }

            // Размер пишем в начале такта, как в нотах: две маленькие цифры
            // одна над другой. Метка узкая и в раскладку не вмешивается
            if (element.metre) {
                const metreX = Math.round(element.x - slot / 2) + 1;
                this.notationMarks.push(this.createMetreSign(element, metreX));
            }
            
            if (element.repeatStart) {
                const leftEdge = element.x - slot / 2;
                // Если здесь же заканчивается другая реприза, отодвигаем знак вправо
                const x = repeatEnds.has(Math.round(leftEdge)) ? leftEdge + 15 : leftEdge;
                this.notationMarks.push(this.createRepeatSign(element, 'start', x, height));
            }
        });
        
        this.renderMeasureNumbers(marks);
        this.updateMeasureInfo();
    }
    
    // Номера тактов: маленькая серая цифра над верхней линейкой в начале такта.
    // Номер сквозной по всей мелодии, как в нотах.
    // Номера тактов: маленькая серая цифра над верхней толстой линейкой в начале
    // такта. Считаем по долям, а не по нотам: граница такта может попасть внутрь
    // длинной ноты, и тогда ноты в начале такта просто нет.
    renderMeasureNumbers(marks) {
        const slot = this.slotWidth();
        const measure = this.measureBeats();
        // Затакт не нумеруем: номер «1» ставится на первый полный такт
        const pickup = this.barLineMode === 'auto' ? this.pickupBeats() : 0;
        let beat = 0;
        let nextNumber = pickup > 0 ? pickup : 0;
        let number = 0;

        this.notes.forEach(element => {
            const beats = this.elementBeats(element);
            const start = beat;
            const end = beat + beats;
            const staff = this.staffContainers[element.system];

            while (nextNumber <= end - 1e-6 && staff) {
                if (nextNumber >= start - 1e-6) {
                    // Номер ставим только в начале такта, где начинается нота.
                    // Над нотой, которая тянется через границу, номера не пишем
                    const atStart = Math.abs(nextNumber - start) < 1e-6;
                    const barNumber = ++number;

                    if (!atStart) {
                        nextNumber += measure;
                        continue;
                    }

                    const label = document.createElement('span');
                    label.className = 'measure-number fade-in';
                    label.textContent = barNumber;
                    label.style.left = Math.round(element.x - slot / 2) + 'px';
                    label.style.top = (STAFF_MAIN_TOP - 14) + 'px';

                    staff.appendChild(label);
                    this.notationMarks.push(label);
                }

                nextNumber += measure;
            }

            beat = end;
        });
    }

    // Размер такта: две цифры одна над другой, как в нотах. Высота цифр
    // маленькая, поэтому метка не растягивает стан
    createMetreSign(element, x) {
        const sign = document.createElement('div');
        sign.className = 'metre-sign fade-in';
        sign.style.left = x + 'px';
        // Две строки по 13px и отступы: центрируем знак по стану
        sign.style.top = (STAFF_MAIN_TOP + (STAFF_MAIN_BOTTOM - STAFF_MAIN_TOP) / 2 - 14) + 'px';
        const parts = String(element.metre || '').split('/');
        sign.innerHTML = '<span>' + (parts[0] || '') + '</span><span>' + (parts[1] || '') + '</span>';
        sign.title = t('metre.title', { meter: element.metre });
        sign.addEventListener('click', (e) => {
            e.stopPropagation();
            this.selectNote(element.id);
        });

        this.systemContainer(element).appendChild(sign);
        return sign;
    }

    createBarLine(element, x) {
        const barLine = document.createElement('div');
        barLine.className = 'bar-line fade-in';
        barLine.style.left = x + 'px';
        barLine.style.top = STAFF_MAIN_TOP + 'px';
        barLine.style.height = (STAFF_MAIN_BOTTOM - STAFF_MAIN_TOP) + 'px';
        barLine.title = t('barline.title', { target: this.elementLabel(element) });
        
        barLine.addEventListener('click', (e) => {
            e.stopPropagation();
            this.selectNote(element.id);
        });
        
        this.systemContainer(element).appendChild(barLine);
        return barLine;
    }
    
    // Стан той строки, в которой стоит элемент
    systemContainer(element) {
        const index = element.system || 0;
        return this.staffContainers[index] || this.staffContainers[0] || this.container;
    }
    
    // side: 'start' - знак |:, 'end' - знак :|
    createRepeatSign(element, side, x, height) {
        const sign = document.createElement('div');
        sign.className = 'repeat-sign ' + side + ' fade-in';
        sign.style.left = x + 'px';
        sign.style.top = STAFF_MAIN_TOP + 'px';
        sign.style.height = height + 'px';
        sign.innerHTML = '<span class="repeat-bar thick"></span>' +
            '<span class="repeat-bar thin"></span>' +
            '<span class="repeat-dot upper"></span>' +
            '<span class="repeat-dot lower"></span>';
        sign.title = t(side === 'start' ? 'barline.repeatStartTitle' : 'barline.repeatEndTitle',
            { target: this.elementLabel(element) });
        
        sign.addEventListener('click', (e) => {
            e.stopPropagation();
            if (side === 'start') {
                element.repeatStart = false;
            } else {
                element.repeatEnd = false;
            }
            this.relayout();
            this.updateBarLineButtons();
        this.updateNotationButtons();

        // При выделении двух и более нот окошко длительности на ноте убираем:
        // длительность меняют кнопки в панели, а точки остаются точечной правкой
        const multiSelected = this.selectedIds.length > 1;
        document.body.classList.toggle('many-selected', multiSelected);
        if (multiSelected) this.closeDurationMenus();
            this.scheduleAutosave();
            this.updateStatus(t(side === 'start' ? 'status.repeatStartOff' : 'status.repeatEndOff'));
        });
        
        this.systemContainer(element).appendChild(sign);
        return sign;
    }
    
    elementLabel(element) {
        return element.isRest ? t('target.rest') : t('target.note', { name: element.displayName });
    }
    
    updateMeasureInfo() {
        const node = document.getElementById('measure-info');
        if (!node) return;
        
        const changesMetre = this.notes.length && this.fileMeters && this.fileMeters.length > 1;

        node.textContent = this.notes.length
            ? (changesMetre
                ? t('staff.metreChanges', { list: this.fileMeters.join(' → '), n: this.measureCount })
                : t('staff.measures', { signature: this.timeSignature, n: this.measureCount }))
            : t('staff.metre', { signature: this.timeSignature });
    }
    
    setTimeSignature(value) {
        this.timeSignature = value || DEFAULT_TIME_SIGNATURE;
        
        const select = document.getElementById('time-signature');
        if (select && select.value !== this.timeSignature) select.value = this.timeSignature;
        
        this.relayout();
        this.scheduleAutosave();
        
        if (this.notes.length) {
            this.updateStatus(t('status.signatureSet', { signature: this.timeSignature, n: this.measureCount }));
        }
    }
    
    setBarLineMode(mode) {
        if (mode !== 'auto' && mode !== 'manual') return;
        this.barLineMode = mode;
        
        const radio = document.querySelector(`input[name="barline-mode"][value="${mode}"]`);
        if (radio) radio.checked = true;
        
        this.relayout();
        this.updateBarLineButtons();
        this.updateNotationButtons();

        // При выделении двух и более нот окошко длительности на ноте убираем:
        // длительность меняют кнопки в панели, а точки остаются точечной правкой
        const multiSelected = this.selectedIds.length > 1;
        document.body.classList.toggle('many-selected', multiSelected);
        if (multiSelected) this.closeDurationMenus();
        this.scheduleAutosave();
        this.updateStatus(t(mode === 'auto' ? 'status.barlinesAuto' : 'status.barlinesManual'));
    }
    
    // Добавление тактовой черты после выделенного элемента (ручной режим)
    addBarLine() {
        if (this.barLineMode !== 'manual') {
            this.updateStatus(t('status.manualOnly'));
            return null;
        }
        
        const note = this.notes.find(n => n.id === this.selectedNoteId);
        if (!note) {
            this.updateStatus(t('status.selectForBarline'));
            return null;
        }
        
        note.hasBarLine = true;
        this.relayout();
        this.updateBarLineButtons();
        this.updateNotationButtons();

        // При выделении двух и более нот окошко длительности на ноте убираем:
        // длительность меняют кнопки в панели, а точки остаются точечной правкой
        const multiSelected = this.selectedIds.length > 1;
        document.body.classList.toggle('many-selected', multiSelected);
        if (multiSelected) this.closeDurationMenus();
        this.updateStatus(t('status.barlineAdded', { target: this.elementLabel(note) }));
        this.scheduleAutosave();
        return note.id;
    }
    
    // Удаление тактовой черты у выделенного элемента (ручной режим)
    removeBarLine() {
        if (this.barLineMode !== 'manual') {
            this.updateStatus(t('status.manualOnly'));
            return false;
        }
        
        const note = this.notes.find(n => n.id === this.selectedNoteId);
        if (!note) return false;
        
        if (!note.hasBarLine) {
            this.updateStatus(t('status.barlineMissing', { target: this.elementLabel(note) }));
            return false;
        }
        
        note.hasBarLine = false;
        this.relayout();
        this.updateBarLineButtons();
        this.updateNotationButtons();

        // При выделении двух и более нот окошко длительности на ноте убираем:
        // длительность меняют кнопки в панели, а точки остаются точечной правкой
        const multiSelected = this.selectedIds.length > 1;
        document.body.classList.toggle('many-selected', multiSelected);
        if (multiSelected) this.closeDurationMenus();
        this.updateStatus(t('status.barlineRemoved', { target: this.elementLabel(note) }));
        this.scheduleAutosave();
        return true;
    }
    
    clearAllBarLines() {
        this.notes.forEach(note => { note.hasBarLine = false; });
        this.relayout();
        this.updateBarLineButtons();
        this.updateNotationButtons();

        // При выделении двух и более нот окошко длительности на ноте убираем:
        // длительность меняют кнопки в панели, а точки остаются точечной правкой
        const multiSelected = this.selectedIds.length > 1;
        document.body.classList.toggle('many-selected', multiSelected);
        if (multiSelected) this.closeDurationMenus();
        this.updateStatus(t('status.barlinesCleared'));
    }
    
    // Начало репризы у выделенного элемента
    toggleRepeatStart() {
        const note = this.notes.find(n => n.id === this.selectedNoteId);
        if (!note) {
            this.updateStatus(t('status.selectForRepeatStart'));
            return false;
        }
        
        note.repeatStart = !note.repeatStart;
        this.relayout();
        this.updateBarLineButtons();
        this.updateNotationButtons();

        // При выделении двух и более нот окошко длительности на ноте убираем:
        // длительность меняют кнопки в панели, а точки остаются точечной правкой
        const multiSelected = this.selectedIds.length > 1;
        document.body.classList.toggle('many-selected', multiSelected);
        if (multiSelected) this.closeDurationMenus();
        this.scheduleAutosave();
        this.updateStatus(t(note.repeatStart ? 'status.repeatStartOn' : 'status.repeatStartOff'));
        return note.repeatStart;
    }
    
    // Конец репризы у выделенного элемента
    toggleRepeatEnd() {
        const note = this.notes.find(n => n.id === this.selectedNoteId);
        if (!note) {
            this.updateStatus(t('status.selectForRepeatEnd'));
            return false;
        }
        
        note.repeatEnd = !note.repeatEnd;
        this.relayout();
        this.updateBarLineButtons();
        this.updateNotationButtons();

        // При выделении двух и более нот окошко длительности на ноте убираем:
        // длительность меняют кнопки в панели, а точки остаются точечной правкой
        const multiSelected = this.selectedIds.length > 1;
        document.body.classList.toggle('many-selected', multiSelected);
        if (multiSelected) this.closeDurationMenus();
        this.scheduleAutosave();
        this.updateStatus(t(note.repeatEnd ? 'status.repeatEndOn' : 'status.repeatEndOff'));
        return note.repeatEnd;
    }
    
    // Состояние кнопок тактовых черт и репризы
    updateBarLineButtons() {
        const note = this.notes.find(n => n.id === this.selectedNoteId);
        const manual = this.barLineMode === 'manual';
        
        const addButton = document.getElementById('btn-add-barline');
        const removeButton = document.getElementById('btn-remove-barline');
        const startButton = document.getElementById('btn-repeat-start');
        const endButton = document.getElementById('btn-repeat-end');
        
        if (addButton) addButton.disabled = !manual || !note;
        if (removeButton) removeButton.disabled = !manual || !note || !note.hasBarLine;
        
        if (startButton) {
            startButton.disabled = !note;
            startButton.classList.toggle('active', !!note && !!note.repeatStart);
        }
        if (endButton) {
            endButton.disabled = !note;
            endButton.classList.toggle('active', !!note && !!note.repeatEnd);
        }
    }
    
    updateStatus(message) {
        document.getElementById('status-message').textContent = message;
        console.log('Status:', message);
    }
    
    // Прокручивает область стана к строке, которая звучит, плавным движением.
    // Если это последняя нота строки, заранее показываем следующую:
    // переключение происходит, пока нота ещё звучит.
    // Вспышка на строке, к которой перешла игра. Плавная прокрутка на планшете
    // может отстать, и тогда непонятно, сменилась строка или нет. Анимируется
    // только прозрачность, поэтому кадры на вспышку не тратятся.
    flashSystem(system, area) {
        const staff = system ? system.querySelector('.staff') : null;
        if (!staff || !area) return;

        let flash = this.lineFlash;
        if (!flash) {
            flash = document.createElement('div');
            flash.className = 'line-flash';
            this.lineFlash = flash;
        }

        const staffRect = staff.getBoundingClientRect();
        const areaRect = area.getBoundingClientRect();
        flash.style.top = Math.round(staffRect.top - areaRect.top + area.scrollTop) + 'px';
        flash.style.height = Math.round(staffRect.height) + 'px';

        if (flash.parentElement !== area) area.appendChild(flash);

        flash.classList.remove('on');
        void flash.offsetWidth; // перезапуск перехода
        flash.classList.add('on');

        clearTimeout(this.flashTimer);
        this.flashTimer = setTimeout(() => flash.classList.remove('on'), 60);
    }
    // Слежение за звучащей строкой.
    //
    // Экран двигается только на ПОСЛЕДНЕЙ ноте строки и поднимает саму
    // играемую строку наверх. Тогда мелодия всегда идёт по второй строке,
    // а над ней остаётся доигранная - обе видны. После первой строки
    // подъёма нет: она и так первая, следующая уже вторая.
    //
    // Мгновенный вариант (перед запуском, при повторе, после перехода)
    // ставит наверх строку с нужной нотой сразу.
    followPlayback(element, options = {}) {
        if (!element) return;

        // Обычная прокрутка - только на последней ноте строки: до неё
        // экран стоит, чтобы играемая строка читалась спокойно.
        // Исключения: мгновенная установка и показ ноты вне игры (ensure)
        if (!options.instant && !options.ensure && !element.lastInSystem) return;

        const area = document.querySelector('.scrollable-area');
        if (!area) return;

        const systemIndex = element.system || 0;
        const staff = this.staffContainers[systemIndex];
        // Именно строка целиком: в неё входят и стан, и ряд аппликатур.
        // Если взять обёртку стана, аппликатуры остаются за краем области.
        const system = staff ? staff.closest('.system') : null;
        if (!system) return;

        // Картинки следующей строки декодируем заранее: иначе первый кадр
        // после перехода тратится на их декодирование, и подсветка замирает
        const nextStaff = this.staffContainers[systemIndex + 1];
        const nextSystem = nextStaff ? nextStaff.closest('.system') : null;
        if (nextSystem) {
            nextSystem.querySelectorAll('img').forEach(img => {
                if (img.decode) img.decode().catch(() => {});
            });
        }

        const areaRect = area.getBoundingClientRect();
        const systemRect = system.getBoundingClientRect();
        const top = systemRect.top - areaRect.top + area.scrollTop;

        // Показ вне игры: если строка и так видна целиком, не дёргаем её
        if (options.ensure) {
            const viewTop = area.scrollTop;
            const viewBottom = viewTop + area.clientHeight;
            if (top >= viewTop && top + systemRect.height <= viewBottom) return;
        }

        const limit = Math.max(0, area.scrollHeight - area.clientHeight);
        const target = Math.max(0, Math.min(top - PLAYBACK_SCROLL_MARGIN, limit));

        // Строка уже стоит наверху - ни вспышки, ни прокрутки. Так же
        // ведёт себя последняя нота первой строки: поднимать нечего
        if (Math.abs(target - area.scrollTop) < 1) return;

        if (!options.instant) this.flashSystem(system, area);

        this.scrollAreaTo(area, target, !!options.instant);
    }

    // Плавная прокрутка области. При отключённой анимации в системе - сразу.
    scrollAreaTo(area, top, instant) {
        const reduce = window.matchMedia &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        
        // Мгновенный переход нужен перед запуском: плавный не успеет к первой ноте
        if (instant || reduce || typeof area.scrollTo !== 'function') {
            area.scrollTop = top;
            return;
        }
        
        area.scrollTo({ top: top, behavior: 'smooth' });
    }
    
    // Подсветка элемента, который звучит сейчас: знак на стане и карточка аппликатуры
    // Узлы подсветки готовим заранее: в кадре не должно быть поиска по документу,
    // иначе подсветка отстаёт от звука на время этого поиска
    prepareHighlightNodes(sequence) {
        // Один обход документа вместо запроса на каждый элемент: при трёхстах
        // нотах это триста поисков по всему документу
        const cards = new Map();
        document.querySelectorAll('.fingering-card[data-note-id]').forEach(card => {
            cards.set(card.getAttribute('data-note-id'), card);
        });

        this.highlightNodes = new Map();
        (sequence || []).forEach(element => {
            if (!element || !element.id) return;
            this.highlightNodes.set(element.id, {
                anchor: element.element,
                card: cards.get(element.id) || null
            });
        });
    }
    // Подсветка звучащего элемента. Снимаем класс только с прошлого: обход
    // всего стана на каждую ноту заметно тормозил подсветку
    highlightElement(element) {        const previousNote = this.playingNote;
        const previousCard = this.playingCard;

        if (previousNote && previousNote.element) previousNote.element.classList.remove('playing');
        if (previousCard) previousCard.classList.remove('playing');

        this.playingNote = null;
        this.playingCard = null;
        
        if (!element) return;
        
        if (element.element) {
            element.element.classList.add('playing');
            this.playingNote = element;
        }
        
        const prepared = this.highlightNodes && this.highlightNodes.get(element.id);
        const card = prepared ? prepared.card : document.querySelector('.fingering-card[data-note-id="' + element.id + '"]');
        if (card) {
            card.classList.add('playing');
            this.playingCard = card;
        }
    }
    
    // Переключение диезов и бемолей переписывает уже добавленные ноты
    setDisplayMode(mode) {
        if (mode !== 'sharps' && mode !== 'flats') return;
        if (this.displayMode === mode) return;
        
        this.displayMode = mode;
        
        this.notes.forEach(element => {
            if (element.isRest) return;
            
            const converted = this.convertNoteName(element.noteName, mode);
            if (!converted) return;
            
            const info = this.getNoteInfoByName(converted);
            const position = this.positions.find(p => p.id === info.positionId);
            if (!position) return;
            
            element.noteName = converted;
            element.displayName = info.displayName;
            element.accidental = this.accidentalOf(info.displayName);
            element.positionId = info.positionId;
            element.y = position.y;
            element.stemUp = this.stemUpFor(element, position.y);
            element.fingering = info.fingering;
            element.fingeringBase = info.fingering ? info.fingering.replace(/_v\d+\.jpg$/, '') : null;
            element.hasFingering = info.hasFingering;
            element.variants = info.variants || 1;
            element.currentVariant = Math.min(element.currentVariant || 1, element.variants);
            if (element.fingeringBase) {
                element.fingering = `${element.fingeringBase}_v${element.currentVariant}.jpg`;
            }
            
            element.element.style.top = position.y + 'px';
            element.element.setAttribute('data-stem', element.stemUp ? 'up' : 'down');
            const label = element.element.querySelector('.note-label');
            if (label) label.textContent = this.displayNoteName(info.displayName);
            this.refreshElement(element);
        });
        
        const selected = this.notes.find(n => n.id === this.selectedNoteId);
        if (selected) {
            document.getElementById('selected-note').textContent = selected.isRest ? t('rest.word') : selected.displayName;
            this.updateFingering(selected);
        }
        
        this.refreshAccidentals();
        this.scheduleAutosave();
        this.updateStatus(t(mode === 'sharps' ? 'status.sharps' : 'status.flats'));
    }
    
    // Диезы и бемоли для выделенных нот, а если ничего не выделено - для
    // всей мелодии. Смешанные знаки в одной пьесе: каждая нота хранит
    // своё написание, поэтому выбор можно делать по частям
    convertAccidentalsMode(mode) {
        if (mode !== 'sharps' && mode !== 'flats') return false;

        const selection = this.selectedElements()
            .filter(element => !element.isRest);
        const targets = selection.length
            ? selection
            : this.notes.filter(element => !element.isRest);
        if (!targets.length) return false;

        this.pushHistory();
        let changed = 0;

        targets.forEach(element => {
            const converted = this.convertNoteName(element.noteName, mode);
            if (!converted) return;

            const info = this.getNoteInfoByName(converted);
            if (!info) return;
            const position = this.positions.find(item => item.id === info.positionId);
            if (!position || !element.element) return;

            if (element.noteName !== converted) changed++;
            element.noteName = converted;
            element.displayName = info.displayName;
            element.accidental = this.accidentalOf(info.displayName);
            element.positionId = info.positionId;
            element.y = position.y;
            element.stemUp = this.stemUpFor(element, position.y);
            element.fingering = info.fingering;
            element.fingeringBase = info.fingering
                ? info.fingering.replace(/_v\d+\.jpg$/, '') : null;
            element.hasFingering = info.hasFingering;
            element.variants = info.variants || 1;
            element.currentVariant = Math.min(element.currentVariant || 1, element.variants);
            if (element.fingeringBase) {
                element.fingering = element.fingeringBase + '_v' +
                    element.currentVariant + '.jpg';
            }

            element.element.style.top = position.y + 'px';
            element.element.setAttribute('data-stem', element.stemUp ? 'up' : 'down');
            const label = element.element.querySelector('.note-label');
            if (label) label.textContent = this.displayNoteName(info.displayName);
            this.refreshElement(element);
        });

        const selectedNote = this.notes.find(note => note.id === this.selectedNoteId);
        if (selectedNote) {
            document.getElementById('selected-note').textContent = selectedNote.isRest
                ? t('rest.word') : selectedNote.displayName;
            this.updateFingering(selectedNote);
        }

        this.relayout();
        this.scheduleAutosave();
        this.updateStatus(t(mode === 'sharps' ? 'status.sharps' : 'status.flats'));
        return changed;
    }

    // Энгармоническая замена: C#4 <-> Db4 и так далее
    convertNoteName(noteName, mode) {
        const replacements = {
            sharps: { 'Db': 'C#', 'Eb': 'D#', 'Gb': 'F#', 'Ab': 'G#', 'Bb': 'A#' },
            flats: { 'C#': 'Db', 'D#': 'Eb', 'F#': 'Gb', 'G#': 'Ab', 'A#': 'Bb' }
        }[mode];
        
        if (!replacements || !noteName) return noteName;
        // Двойные знаки не переписываем: F## - это не F#
        if (/^[A-G](#{2}|bb)/.test(String(noteName))) return noteName;
        
        const prefix = noteName.slice(0, 2);
        return replacements[prefix] ? replacements[prefix] + noteName.slice(2) : noteName;
    }
    
    // Единый формат сохранения для файла и LocalStorage
    serializeMelody() {
        return {
            // Паузы-сетка по длине записи в файл не идут: это только вид стана
            elements: this.notes.filter(note => !note.gridRest).map(note => ({
                isRest: !!note.isRest,
                positionId: note.positionId,
                noteName: note.noteName,
                displayName: note.displayName,
                duration: note.duration,
                dotted: Playback.dotCount(note.dotted),
                // Лиги и триоли: без них отмена и автосохранение их теряют
                tiedToNext: !!note.tiedToNext,
                slurStart: !!note.slurStart,
                slurEnd: !!note.slurEnd,
                tuplet: note.tuplet || null,
                // Точное время из MusicXML: записываемая длительность его не
                // всегда выражает, а играть надо по настоящему времени
                beats: typeof note.beats === 'number' ? note.beats : null,
                currentVariant: note.currentVariant || 1,
                // Форшлаг времени не занимает: без пометки он станет обычной нотой
                isGrace: !!note.isGrace,
                // Перечёркнутый форшлаг или appoggiatura
                graceSlash: !!note.graceSlash,
                hasBarLine: !!note.hasBarLine,
                repeatStart: !!note.repeatStart,
                repeatEnd: !!note.repeatEnd,
                // Вольты: без них концовки пропадут после перезагрузки
                voltaStart: note.voltaStart || null,
                voltaStop: !!note.voltaStop,
                // Слой «как играть»: без него знаки пропадут после перезагрузки
                articulations: note.articulations || null,
                fermata: !!note.fermata,
                ornaments: note.ornaments || null,
                breathMark: !!note.breathMark,
                scoop: !!note.scoop,
                glissStart: !!note.glissStart,
                glissStop: !!note.glissStop,
                stem: note.stem || null,
                beams: note.beams || null,
                dynamics: note.dynamics || null,
                wedgeStart: note.wedgeStart || null,
                wedgeStop: !!note.wedgeStop,
                words: note.words || null,
                segnoMark: note.segnoMark || null,
                codaMark: note.codaMark || null,
                segnoSign: !!note.segnoSign,
                codaSign: !!note.codaSign,
                dacapo: !!note.dacapo,
                dalsegno: note.dalsegno || null,
                tocoda: note.tocoda || null,
                fine: !!note.fine,
                keyFifths: typeof note.keyFifths === 'number' ? note.keyFifths : null,
                octaveShift: note.octaveShift || null,
                barStyle: note.barStyle || null,
                barStyleSide: note.barStyleSide || null,
                noteheadParens: !!note.noteheadParens,
                // Размер, который пишется в начале этого такта
                metre: note.metre || null
            })),
            settings: {
                imageSize: this.imageSize,
                showNoteNames: this.showNoteNames,
                showFingerings: this.showFingerings,
                loopPlayback: this.loopPlayback,
                loopRepeats: this.loopRepeats,
                metronome: this.metronome,
                metronomeVolume: this.metronomeVolume,
                appSoundShift: this.appSoundShift,
                saxShift: this.saxShift,
                soundingNames: this.soundingNames,
                graceSlashMode: this.graceSlashMode,
                duplicateAccidentals: this.duplicateAccidentals,
                countIn: this.countIn,
                displayMode: this.displayMode,
                tempo: this.tempo,
                timeSignature: this.timeSignature,
                barLineMode: this.barLineMode,
                // Ключевые знаки: без них тональность теряется при перезапуске
                keyFifths: this.keyFifths
            },
            // Сопровождение живёт отдельно от стана, но пропадать при
            // перезагрузке страницы не должно: сохраняем его и его настройки
            accompaniment: (this.accompaniment || []).map(note => ({
                midi: note.midi,
                startBeat: note.startBeat,
                beats: note.beats,
                drum: !!note.drum,
                trackIndex: note.trackIndex,
                trackName: note.trackName
            })),
            accompanimentSettings: this.accompanimentSettings || {},
            mainMuted: this.mainMuted,
            accompanimentMuted: this.accompanimentMuted,
            volumePanelOpen: this.volumePanelOpen,
            fragment: this.fragmentIndices(),
            mainVolume: this.mainVolume,
            accompanimentVolume: this.accompanimentVolume,
            accompanimentShift: this.accompanimentShift,
            accompanimentShiftLinked: this.accompanimentShiftLinked,
            // «Все вверх/вниз»: мелодия уже записана сдвинутой, а
            // сопровождение играется с этим сдвигом. Без сохранения
            // после открытия файла мелодия и сопровождение расходились
            allTransposeShift: this.allTransposeShift || 0,
            timestamp: new Date().toISOString(),
            version: '1.5.0',
            range: 'C2 - F#6'
        };
    }
    
    // Автосохранение после каждого изменения: раньше оно висело только на закрытии
    // вкладки и терялось, если вкладку закрывали не штатно.
    scheduleAutosave() {
        if (this.loading) return;
        clearTimeout(this.autosaveTimer);
        this.autosaveTimer = setTimeout(() => this.saveToLocalStorage(true), 400);
    }
    
    saveToLocalStorage(silent = false) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(this.serializeMelody()));
            if (!silent) this.updateStatus(t('status.savedLocal'));
            return true;
        } catch (error) {
            this.updateStatus(t('status.saveError', { message: error.message }));
            return false;
        }
    }
    
    // Восстановление мелодии из сохранённых данных. Понимает и новый формат (elements),
    // и старый (notes) - чтобы ранее сохранённые мелодии не потерялись.
    applyMelody(data) {
        // Новая мелодия - новые круги: счёт прежней пьесы не переносим
        this.loopCount = 0;
        this.loopCounterVisible = false;
        this.updateLoopCounter();

        // Новая мелодия - новое сопровождение: аудио-файл прежней пьесы
        // к ней не подходит и только мешал бы
        if (this.audioTrackBuffer) this.applyAudioTrack(null, '');

        // Загрузка из файла заменяет мелодию целиком - это как открытие
        // документа. История отката начинается заново: иначе первый же откат
        // вернул бы прежнюю мелодию, а выглядит это как пропажа всех нот.
        if (!this.restoring) {
            this.history.length = 0;
            this.redoHistory.length = 0;
            this.updateHistoryButtons();
        }
        
        const elements = (data && (data.elements || data.notes)) || [];
        
        this.loading = true;
        this.clearAllNotes();
        
        elements.forEach(item => {
            const elementId = item.isRest
                ? this.addRest(null, { silent: true })
                : this.addNote(item.positionId, item.noteName, null, { silent: true });
            if (!elementId) return;
            
            const element = this.notes.find(n => n.id === elementId);
            if (!element) return;
            
            element.duration = item.duration || 4;
            element.dotted = Playback.dotCount(item.dotted);
            // Лиги и триоли приходят из файла или из отката
            element.tiedToNext = !!item.tiedToNext;
            element.slurStart = !!item.slurStart;
            element.slurEnd = !!item.slurEnd;
            element.tuplet = item.tuplet || null;
            // Форшлаг: времени не занимает, знак мельче
            if (item.isGrace) {
                element.isGrace = true;
                element.beats = 0;
                element.graceSlash = !!item.graceSlash;
            }
            // Точное время: приходит из MusicXML и из автосохранения
            if (element.isGrace) {
                element.beats = 0;
            } else if (typeof item.beats === 'number' && item.beats > 0) {
                element.beats = item.beats;
            } else {
                delete element.beats;
            }
            
            // Возвращаем выбранный вариант аппликатуры
            if (!element.isRest && element.hasFingering && item.currentVariant > 1) {
                element.currentVariant = Math.min(item.currentVariant, element.variants);
                if (element.fingeringBase) {
                    element.fingering = `${element.fingeringBase}_v${element.currentVariant}.jpg`;
                }
            }
            element.hasBarLine = !!item.hasBarLine;
            element.repeatStart = !!item.repeatStart;
            element.repeatEnd = !!item.repeatEnd;
            element.voltaStart = item.voltaStart || null;
            element.voltaStop = !!item.voltaStop;
            // Слой «как играть»
            element.articulations = Array.isArray(item.articulations) ? item.articulations.slice() : null;
            element.fermata = !!item.fermata;
            element.ornaments = Array.isArray(item.ornaments) ? item.ornaments.slice() : null;
            element.breathMark = !!item.breathMark;
            element.scoop = !!item.scoop;
            element.glissStart = !!item.glissStart;
            element.glissStop = !!item.glissStop;
            element.stem = item.stem || null;
            element.beams = Array.isArray(item.beams) ? item.beams.map(function (beam) {
                return { number: beam.number, value: beam.value };
            }) : null;
            element.dynamics = item.dynamics || null;
            element.wedgeStart = item.wedgeStart || null;
            element.wedgeStop = !!item.wedgeStop;
            element.words = Array.isArray(item.words) ? item.words.map(function (word) {
                return { text: word.text, placement: word.placement || 'above' };
            }) : null;
            element.segnoMark = item.segnoMark || null;
            element.codaMark = item.codaMark || null;
            element.segnoSign = !!item.segnoSign;
            element.codaSign = !!item.codaSign;
            element.dacapo = !!item.dacapo;
            element.dalsegno = item.dalsegno || null;
            element.tocoda = item.tocoda || null;
            element.fine = !!item.fine;
            element.keyFifths = typeof item.keyFifths === 'number' ? item.keyFifths : null;
            element.octaveShift = item.octaveShift || null;
            element.barStyle = item.barStyle || null;
            element.barStyleSide = item.barStyleSide || null;
            element.noteheadParens = !!item.noteheadParens;
            // Размер над тактом: старый формат его не знал
            element.metre = item.metre || null;

            // Штиль и рёбра: пересчитываем, когда все поля уже на месте
            element.stemUp = this.stemUpFor(element, element.y);
            if (element.element) {
                element.element.setAttribute('data-stem', element.stemUp ? 'up' : 'down');
                this.refreshElement(element);
            }
        });
        
        this.applySettings(data && data.settings);
        
        this.loading = false;
        this.deselectNote();
        this.relayout();
    }
    
    // Загрузка мелодии из MIDI-файла: разбор, преобразование и перенос на стан.
    // Возвращает сведения о переносе, чтобы их можно было проверить.
    // Инструменты в MIDI разделяются КАНАЛАМИ, а не дорожками. В формате 1
    // у каждой дорожки свой канал, и это одно и то же, но в формате 0 все
    // инструменты лежат в одной дорожке - и раньше весь файл считался одним
    // инструментом, поэтому выбора дорожки не появлялось вовсе
    midiChannels(parsed) {
        const tracks = parsed.tracks || [];
        // Общий список нот; если разбор его не отдал, собираем из дорожек
        let notes = parsed.notes;
        if (!notes || !notes.length) {
            notes = [];
            tracks.forEach(track => {
                (track.notes || []).forEach(note => notes.push(note));
            });
        }

        const byChannel = new Map();
        notes.forEach(note => {
            const channel = Number(note.channel) || 0;
            if (!byChannel.has(channel)) byChannel.set(channel, []);
            byChannel.get(channel).push(note);
        });

        // Имя дорожки годится, только если в ней один канал: иначе в формате 0
        // все инструменты получили бы одно название
        const namesByChannel = new Map();
        tracks.forEach(track => {
            const trackNotes = track.notes || [];
            if (!trackNotes.length) return;
            const channels = new Set(trackNotes.map(note => Number(note.channel) || 0));
            if (channels.size !== 1) return;
            const channel = Array.from(channels)[0];
            if (!namesByChannel.has(channel)) namesByChannel.set(channel, track.name || '');
        });

        const programs = {};
        tracks.forEach(track => Object.assign(programs, track.programs || {}));

        var list = Array.from(byChannel.keys()).sort((a, b) => a - b).map(channel => {
            // Десятый канал в MIDI - ударные
            const isDrums = channel === 9;
            let name = namesByChannel.get(channel) || '';

            if (isDrums) {
                name = name ? (name + ' · ' + t('midi.channelDrums')) : t('midi.channelDrums');
            } else {
                let instrument = '';
                if (typeof programs[channel] === 'number' && Midi.instrumentName) {
                    instrument = Midi.instrumentName(programs[channel]);
                }
                if (instrument) name = name ? (name + ' · ' + instrument) : instrument;
            }
            if (!name) name = t('midi.track', { n: channel + 1 });

            return {
                id: 'ch' + channel,
                name: name,
                noteCount: byChannel.get(channel).length,
                polyphonic: false,
                channel: channel
            };
        });

        // Две дорожки с одной программой назывались бы одинаково: добавляем
        // номер канала, иначе в списке не выбрать
        var sameName = {};
        list.forEach(item => { sameName[item.name] = (sameName[item.name] || 0) + 1; });
        list.forEach(item => {
            if (sameName[item.name] > 1) item.name += ' · ' + t('midi.channel', { n: item.channel + 1 });
        });

        return list;
    }
    // Аккомпанемент из MIDI: все каналы, кроме выбранного
    buildMidiAccompaniment(parsed, chosenChannel) {
        const ppq = parsed.ppq || parsed.division || 480;
        if (!parsed.notes || !ppq) return [];

        const notes = [];
        parsed.notes.forEach(note => {
            const channel = Number(note.channel) || 0;
            if (channel === chosenChannel) return;
            // Десятый канал в MIDI - ударные. Звука барабанов у приложения нет,
            // поэтому они пойдут щелчками: выбрасывать ритм нельзя
            notes.push({
                midi: note.midi,
                startBeat: (note.startTick || note.tick || 0) / ppq,
                beats: (note.durationTicks || 0) / ppq,
                drum: channel === 9,
                trackIndex: note.trackIndex,
                trackName: note.trackName
            });
        });
        return notes;
    }

    // Открытие MIDI: если инструментов несколько, спрашиваем, какой грузить
    openMidiBuffer(buffer) {
        const parsed = Midi.parse(buffer);
        if (!parsed || !parsed.ok || !parsed.notes || !parsed.notes.length) {
            return Promise.resolve(this.applyMidiBuffer(buffer));
        }

        const channels = this.midiChannels(parsed);
        if (channels.length <= 1) return Promise.resolve(this.applyMidiBuffer(buffer));

        return this.choosePart(channels).then(chosen => {
            const channel = Number(String(chosen).replace('ch', ''));
            return this.applyMidiBuffer(buffer, channel);
        });
    }

    applyMidiBuffer(buffer, onlyChannel) {
        const parsed = Midi.parse(buffer);
        
        if (!parsed.ok) {
            const reason = (parsed.errors && parsed.errors.length)
                ? parsed.errors[0]
                : t('midi.badFile');
            this.updateStatus(t('midi.failed', { reason: reason }));
            return null;
        }
        
        // Инструменты в MIDI разделяются каналами. Если выбран один, его ноты
        // идут на стан, а остальные - в аккомпанемент.
        // Считаем сопровождение здесь, а применяем ПОСЛЕ разметки стана:
        // разметка очищает сопровождение прежнего файла, и раньше только что
        // собранное сопровождение затиралось тут же - из MIDI оно пропало
        let accompaniment = [];
        if (onlyChannel !== undefined && onlyChannel !== null) {
            const allNotes = parsed.notes || [];
            const names = {};
            this.midiChannels(parsed).forEach(item => { names[item.channel] = item.name; });

            const ofChannel = channel => (Number(channel) || 0);

            // Аккомпанемент - ноты всех каналов, кроме выбранного. Имя канала
            // уходит в панель сопровождения: по нему видно, что это за дорожка
            const others = allNotes
                .filter(note => ofChannel(note.channel) !== onlyChannel)
                .map(note => {
                    const channel = ofChannel(note.channel);
                    return Object.assign({
                        trackIndex: channel,
                        trackName: names[channel] || t('midi.track', { n: channel + 1 })
                    }, note);
                });

            accompaniment = this.buildMidiAccompaniment(
                { notes: others, ppq: parsed.ppq || parsed.division },
                onlyChannel
            );
            parsed.notes = allNotes.filter(note => ofChannel(note.channel) === onlyChannel);
        }
        
        // MIDI хранит концертную высоту, а транспонирующие инструменты
        // пишутся выше (альт - на большую сексту). Guitar Pro и ноты
        // показывают партию как записанную, поэтому переносим ноты в
        // письменную высоту и ставим пресет инструмента по его программе
        const melodyChannel = (onlyChannel !== undefined && onlyChannel !== null)
            ? Number(onlyChannel)
            : (parsed.notes.length ? (Number(parsed.notes[0].channel) || 0) : 0);
        const program = parsed.programs ? parsed.programs[melodyChannel] : undefined;
        const instrumentShift = (typeof Midi.instrumentShift === 'function')
            ? Midi.instrumentShift(program) : 0;

        if (instrumentShift) {
            // Написанное = звучащее минус сдвиг инструмента (у альта +9)
            parsed.notes = parsed.notes.map(note => Object.assign({}, note, {
                midi: note.midi - instrumentShift
            }));
            this.appSoundShift = this.clampShift(instrumentShift);
            this.saxShift = this.clampShift(instrumentShift);
            // Партия в файле теперь как записанная для этого инструмента
            // (fileTranspose ставим ниже: разметка стана его обнуляет)
        }

        const converted = Midi.toElements(parsed);
        
        if (!converted.elements.length) {
            this.updateStatus(t('midi.empty'));
            return null;
        }
        
        // Написание нот по ключу: в бемольных тональностях пишем бемолями,
        // в диезных - диезами. Если знаков при ключе нет, остаётся
        // настройка (сядем на текущий режим)
        const midiFifths = parsed.keySignature &&
            typeof parsed.keySignature.fifths === 'number'
            ? parsed.keySignature.fifths : null;
        const spellingMode = midiFifths === null
            ? this.displayMode
            : (midiFifths < 0 ? 'flats' : (midiFifths > 0 ? 'sharps' : this.displayMode));
        if (spellingMode === 'flats') {
            converted.elements.forEach(element => {
                if (element.isRest) return;
                element.noteName = this.convertNoteName(element.noteName, 'flats');
                element.displayName = element.noteName;
            });
        }
        this.displayMode = spellingMode;

        // Размер может меняться по ходу пьесы: тогда тактовые черты пришли
        // из файла (hasBarLine), и стан рисует их в ручном режиме. Режим
        // ставим до разметки, чтобы не перерисовывать стан лишний раз
        this.barLineMode = (converted.stats && converted.stats.variableMeter) ? 'manual' : 'auto';
        const modeRadio = document.querySelector(
            'input[name="barline-mode"][value="' + this.barLineMode + '"]');
        if (modeRadio) modeRadio.checked = true;

        this.applyMelody({
            elements: converted.elements,
            settings: {
                imageSize: this.imageSize,
                showNoteNames: this.showNoteNames,
                showFingerings: this.showFingerings,
                loopPlayback: this.loopPlayback,
                loopRepeats: this.loopRepeats,
                metronome: this.metronome,
                metronomeVolume: this.metronomeVolume,
                appSoundShift: this.appSoundShift,
                saxShift: this.saxShift,
                soundingNames: this.soundingNames,
                duplicateAccidentals: this.duplicateAccidentals,
                countIn: this.countIn,
                displayMode: this.displayMode
            }
        });
        
        // Сопровождение ставим только теперь: разметка стана его очищает
        this.accompaniment = accompaniment;
        this.renderAccompanimentPanel();

        // Транспозиция партии для сдвига сопровождения: MIDI-партия теперь
        // записана для выбранного инструмента, аккомпанемент концертный
        this.fileTranspose = instrumentShift ? this.clampShift(instrumentShift) : 0;

        // Размеры файла: разметка стана их не знает, ставим после неё
        this.fileMeters = (converted.stats && converted.stats.meters) || [];
        if (this.fileMeters.length > 1) this.updateMeasureInfo();

        // Инструмент выбран заранее (альт, тенор): сопровождение из MIDI
        // звучит вместе с мелодией и получает тот же сдвиг. Связь при этом
        // включаем заново: прежний ручной 0 к новой пьесе не относится
        this.accompanimentShiftLinked = true;
        this.syncAccompanimentShift();

        this.applyMidiSettings(converted);

        // Тональность из MIDI: ставленные ею знаки при ключе зависят от
        // инструмента (у альта - на три диеза больше, чем в концертной)
        if (parsed.keySignature && typeof parsed.keySignature.fifths === 'number') {
            this.keyFifths = Math.max(-7, Math.min(7, Math.round(parsed.keySignature.fifths)));
            if (instrumentShift) this.keyFifths = this.transposedKeyFifths(-instrumentShift);
            this.relayout();
        }

        this.updateStatus(this.midiStatusText(converted, instrumentShift));
        
        return converted;
    }
    
    // Размер из файла: если такого нет в списке приложения (2/2 и подобные),
    // показываем ближайший по длине такта
    applyFileTimeSignature(signature) {
        if (!signature) return;
        const text = String(signature);
        const select = document.getElementById('time-signature');
        const known = select &&
            Array.prototype.some.call(select.options, option => option.value === text);

        if (known) {
            this.setTimeSignature(text);
            return;
        }

        const parts = text.split('/');
        const beats = (Number(parts[0]) || 4) * 4 / (Number(parts[1]) || 4);
        const fallback = beats >= 6 ? '6/8' : beats >= 4 ? '4/4' : beats >= 3 ? '3/4' : '2/4';
        const fallbackKnown = select &&
            Array.prototype.some.call(select.options, option => option.value === fallback);
        if (fallbackKnown) this.setTimeSignature(fallback);
    }

    // Темп и размер такта из файла переносим, если приложение их поддерживает
    applyMidiSettings(converted) {
        if (converted.tempoBpm) {
            this.setTempo(Math.max(30, Math.min(240, converted.tempoBpm)));
        }
        
        const signature = converted.timeSignature;
        if (!signature) return;
        this.applyFileTimeSignature(signature.numerator + '/' + signature.denominator);
    }
    
    // Что сказать о загруженном файле: сколько нот, одноголосый ли он,
    // не пришлось ли переносить и не потерялось ли что-то
    midiStatusText(converted, instrumentShift) {
        const stats = converted.stats;
        const poly = stats.polyphony;
        
        let text = t('midi.loaded', { notes: stats.notes, rests: stats.rests });
        
        text += poly.isMonophonic
            ? t('midi.monophonic')
            : t('midi.polyphonic', { max: poly.maxSimultaneous });
        
        if (converted.shift) text += t('midi.shifted', { semitones: converted.shift });
        if (stats.skipped) text += t('midi.skipped', { n: stats.skipped });
        // Размер меняется внутри пьесы: об этом стоит сказать, иначе
        // «Размер: 4/4» рядом с разными по длине тактами выглядит ошибкой
        if (stats.variableMeter && stats.meters && stats.meters.length) {
            text += t('midi.meterChanges', { list: stats.meters.join(' → ') });
        }
        
        return text;
    }
    
    // Чтение выбранного MIDI-файла
    // Чтение MIDI-файла. Возвращает обещание: по нему удобно дождаться
    // разбора, не подбирая задержку - разбор асинхронный.
    readMidiFile(file) {
        if (!file) return Promise.resolve(false);

        if (typeof FileReader === 'undefined') {
            this.updateStatus(t('midi.failed', { reason: t('midi.badFile') }));
            return Promise.resolve(false);
        }

        return new Promise(resolve => {
            const reader = new FileReader();

            reader.onload = () => {
                try {
                    resolve(this.openMidiBuffer(reader.result));
                } catch (error) {
                    this.updateStatus(t('midi.failed', { reason: error.message }));
                    resolve(false);
                }
            };

            reader.onerror = () => {
                this.updateStatus(t('midi.failed', { reason: t('midi.badFile') }));
                resolve(false);
            };

            reader.readAsArrayBuffer(file);
        });
    }
    
    applySettings(settings) {
        if (settings && settings.appSoundShift !== undefined) {
            this.appSoundShift = this.clampShift(settings.appSoundShift);
        }

        // Файлы прежних версий хранили один сдвиг: читаем его как оба
        if (settings && settings.appSoundShift === undefined && settings.instrumentTranspose !== undefined) {
            this.appSoundShift = this.clampShift(settings.instrumentTranspose);
            this.saxShift = this.appSoundShift;
        }

        if (settings && settings.saxShift !== undefined) {
            this.saxShift = this.clampShift(settings.saxShift);
        }

        if (settings && settings.soundingNames !== undefined) {
            this.soundingNames = !!settings.soundingNames;
        }

        // Черта у форшлагов
        if (settings && settings.graceSlashMode !== undefined) {
            this.applyGraceSlashMode(settings.graceSlashMode, true);
        }

        // Дублировать знаки при ключе
        if (settings && settings.duplicateAccidentals !== undefined) {
            this.setDuplicateAccidentals(settings.duplicateAccidentals, true);
        }

        // Ключевые знаки из сохранения
        if (settings && typeof settings.keyFifths === 'number') {
            this.keyFifths = Math.max(-7, Math.min(7, Math.round(settings.keyFifths)));
        }

        // Файлы прежних версий хранили обратный флаг: читаем его наоборот
        if (settings && settings.soundingNames === undefined && settings.fingeringLinked !== undefined) {
            this.soundingNames = !settings.fingeringLinked;
        }

        // Сопровождение идёт за сдвигом инструмента, если связь не снята
        if (typeof this.syncAccompanimentShift === 'function') {
            this.syncAccompanimentShift();
        }

        if (!settings) return;
        
        if (settings.imageSize) {
            this.updateImageSize(settings.imageSize);
            const slider = document.getElementById('image-size-slider');
            if (slider) slider.value = settings.imageSize;
        }
        
        if (settings.showNoteNames !== undefined) {
            this.updateNoteNamesVisibility(settings.showNoteNames);
            const checkbox = document.getElementById('show-note-names');
            if (checkbox) checkbox.checked = settings.showNoteNames;
        }
        
        if (settings.showFingerings !== undefined) {
            this.setFingeringsVisible(settings.showFingerings, true);
        }
        
        if (settings.loopPlayback !== undefined) {
            this.setLoopPlayback(settings.loopPlayback, true);
        }

        if (settings.loopRepeats !== undefined) {
            this.setLoopRepeats(settings.loopRepeats);
        }

        // Метроном и отсчёт сохраняются вместе с остальными настройками:
        // после обновления страницы они остаются такими, как их оставили
        if (settings.countIn !== undefined) {
            this.countIn = !!settings.countIn;
            const countInBox = document.getElementById('count-in-on');
            if (countInBox) countInBox.checked = this.countIn;
        }

        if (settings.metronome !== undefined) {
            this.setMetronome(!!settings.metronome);
        }

        if (settings.metronomeVolume !== undefined) {
            this.metronomeVolume = Math.max(0, Math.min(1, Number(settings.metronomeVolume) || 0));
            const metronomeSlider = document.getElementById('metronome-volume');
            if (metronomeSlider) metronomeSlider.value = String(Math.round(this.metronomeVolume * 100));
            if (this.melodyPlayer) this.melodyPlayer.setMetronomeVolume(this.metronomeVolume);
        }
        
        if (settings.displayMode) {
            this.displayMode = settings.displayMode;
            const radio = document.querySelector(`input[name="accidentals-mode"][value="${settings.displayMode}"]`);
            if (radio) radio.checked = true;
        }
        
        if (settings.tempo) {
            this.setTempo(settings.tempo);
        }
        
        if (settings.timeSignature) {
            this.setTimeSignature(settings.timeSignature);
        }
        
        if (settings.barLineMode) {
            this.setBarLineMode(settings.barLineMode);
        }
    }
    
    // Сдвиг инструмента: ноты и аппликатуры остаются на месте, меняется только
    // высота звука. 0 - нота звучит как записана, -12 - на октаву ниже
    // Аппликатура записанной ноты с учётом сдвига инструмента. Нота на стане
    // остаётся, но на инструменте со сдвигом её берут другим набором клавиш:
    // аппликатуру показываем для ноты, которая на этом инструменте звучит
    // так же, то есть для ноты, сдвинутой в обратную сторону
    // Сдвиг звука в полутонах. Отсчёт ведётся от значения по умолчанию (-12):
    // при нём нота звучит ровно так, как подписана, и смена значения сдвигает
    // звук относительно этой точки, а не от нуля
    soundSemitones() {
        // Звук приложения: сколько стоит в настройке, столько и сдвиг.
        // Ноль означает, что нота звучит ровно как записана, как у пианино
        return Number(this.appSoundShift) || 0;
    }
    fingeringFor(noteName) {
        const written = this.getNoteInfoByName(noteName);
        // Аппликатура всегда та, которой этот звук берётся на инструменте:
        // сдвиг приложения минус сдвиг инструмента. Флажок подписей на неё
        // не влияет - он отвечает только за названия нот
        const shift = (Number(this.appSoundShift) || 0) - (Number(this.saxShift) || 0);

        if (!shift || !written) return written;

        const shiftedName = Playback.transposeNoteName(noteName, shift);
        const shifted = shiftedName === noteName ? written : this.getNoteInfoByName(shiftedName);

        // Если у сдвинутой ноты аппликатуры нет, показываем честно, что её
        // нет: подставлять картинку другой ноты нельзя, это путает
        return shifted || written;
    }

    // Пересчитать аппликатуры всех нот: вызывается при смене сдвига инструмента
    // Аппликатуры по текущим настройкам: только поля нот, без перерисовки
    recomputeFingerings() {
        this.notes.forEach(note => {
            if (note.isRest) return;

            const info = this.fingeringFor(note.noteName);
            if (!info) return;

            // Имя файла собираем с учётом выбранного варианта: иначе при
            // пересчёте терялся вариант, выбранный пользователем
            const base = info.fingering ? info.fingering.replace(/_v\d+\.jpg$/, '') : null;
            const variants = info.variants || 1;
            const variant = Math.min(note.currentVariant || 1, variants);

            note.fingeringBase = base;
            note.fingering = base ? (base + '_v' + variant + '.jpg') : null;
            note.hasFingering = info.hasFingering;
            note.variants = variants;

            // Выбранный вариант аппликатуры не сбрасываем: при смене сдвига
            // количество вариантов может измениться, но выбор пользователя важнее
        });

    }

    // Пересчитать и сразу перерисовать карточки
    refreshInstrumentFingerings() {
        this.recomputeFingerings();
        this.updateAllFingerings();
    }
    // Сдвиг звука приложения: насколько звук отличается от нот на стане
    // Сдвиг подписей нот. Связь выключена - нотоносец связан со звуком,
    // поэтому имена показываем в звучащей октаве. Связь включена - показываем
    // стандартные саксофонные имена, как их читает саксофонист
    displayShift() {
        // Написанная подпись - само имя ноты, без всяких сдвигов: как в файле.
        // Звучащая идёт за звуком приложения, чтобы подпись совпадала со слухом
        return this.soundingNames ? this.soundSemitones() : 0;
    }

    displayNoteName(noteName) {
        const shift = this.displayShift();
        if (!shift) return noteName;

        return Playback.transposeNoteName(noteName, shift);
    }

    // Подписи нот перерисовываем при смене сдвигов
    refreshNoteLabels() {
        this.notes.forEach(element => {
            if (element.isRest || !element.element) return;

            const label = element.element.querySelector('.note-label');
            if (label) label.textContent = this.displayNoteName(element.noteName);
        });
    }

    setAppSoundShift(value) {
        this.appSoundShift = this.clampShift(value);
        this.afterShiftChange();

        return this.appSoundShift;
    }

    // Сдвиг звука инструмента: насколько саксофон звучит выше или ниже аппликатуры
    setSaxSoundShift(value) {
        this.saxShift = this.clampShift(value);
        this.afterShiftChange();

        return this.saxShift;
    }

    // Связь аппликатуры со станом
    setSoundingNames(value) {
        this.soundingNames = !!value;
        this.afterShiftChange();

        return this.soundingNames;
    }

    clampShift(value) {
        let semitones = Math.round(Number(value));
        if (!Number.isFinite(semitones)) semitones = 0;

        return Math.max(-24, Math.min(24, semitones));
    }

    // Общее после смены любой настройки: звук, аппликатуры, пресеты и пример
    afterShiftChange() {
        // Если звук изменился во время игры, остаток мелодии перепланируем:
        // короткая заминка здесь - осознанный выбор в пользу верного звука
        const needsReplan = !!this.melodyPlayer && this.melodyPlayer.playing &&
            this.melodyPlayer.transpose !== this.soundSemitones();

        // Плееру всегда отдаём сдвиг от точки отсчёта, а не сырое значение
        if (this.melodyPlayer) this.melodyPlayer.setTranspose(this.soundSemitones());

        this.refreshInstrumentFingerings();
        this.refreshNoteLabels();
        this.syncFineControls();
        this.syncPresetHighlight();
        this.updateInstrumentExample();

        // Сопровождение едет вместе с инструментом, если связь не снята
        this.syncAccompanimentShift();

        this.updateStatus(t('status.shifts', {
            app: this.appSoundShift,
            sax: this.saxShift
        }));

        this.scheduleAutosave();

        if (needsReplan) this.melodyPlayer.replan(this.soundSemitones());
    }

    // Поля тонкой настройки и флажок приводятся к текущим значениям
    syncFineControls() {
        const appInput = document.getElementById('app-sound-shift');
        if (appInput && parseInt(appInput.value, 10) !== this.appSoundShift) {
            appInput.value = this.appSoundShift;
        }

        const saxInput = document.getElementById('sax-sound-shift');
        if (saxInput && parseInt(saxInput.value, 10) !== this.saxShift) {
            saxInput.value = this.saxShift;
        }

        const linked = document.getElementById('fingering-linked');
        if (linked) linked.checked = !!this.soundingNames;
    }

    // Подсветка пресета, который совпал с тонкой настройкой
    // Панель сопровождения: общая громкость и строка на каждую дорожку
    // Итоговый сдвиг сопровождения: «все вверх/вниз» плюс своё поле
    applyAccompanimentShift() {
        if (this.melodyPlayer) {
            this.melodyPlayer.setAccompanimentTranspose(
                this.accompanimentShift + this.allTransposeShift);
        }
    }

    // Связанный сдвиг: пока связь включена, сопровождение повторяет сдвиг
    // инструмента. Раньше при открытии файла с альтом мелодия уезжала на
    // -9, а сопровождение оставалось на 0 - и приходилось править вручную
    // Куда должно встать сопровождение: мелодия звучит как написанное плюс
    // сдвиг инструмента, а партия в файле, возможно, уже транспонирована.
    // Аккомпанемент концертный, поэтому его сдвиг = инструмент минус
    // транспозиция партии: нет сдвига в файле - всё едет за инструментом,
    // партия альта при альте - 0, партия тенора при альте - +5
    accompanimentShiftTarget() {
        const instrument = Number(this.appSoundShift) || 0;
        const partTranspose = Number(this.fileTranspose) || 0;
        return this.clampShift(instrument - partTranspose);
    }

    syncAccompanimentShift() {
        if (!this.accompanimentShiftLinked) return this.accompanimentShift;

        this.accompanimentShift = this.accompanimentShiftTarget();
        const field = document.getElementById('accompaniment-shift');
        if (field) field.value = String(this.accompanimentShift);
        this.applyAccompanimentShift();
        return this.accompanimentShift;
    }

    // Ручная правка поля: своё значение отключает связь, совпадение с
    // инструментом - снова включает
    setAccompanimentShift(value) {
        const shift = this.clampShift(Number(value) || 0);
        this.accompanimentShift = shift;
        this.accompanimentShiftLinked = shift === this.accompanimentShiftTarget();

        const field = document.getElementById('accompaniment-shift');
        if (field) field.value = String(shift);
        this.applyAccompanimentShift();

        return shift;
    }

    renderAccompanimentPanel() {
        const panel = document.getElementById('accompaniment-panel');
        const list = document.getElementById('accompaniment-tracks');
        const master = document.getElementById('accompaniment-volume');
        const row = document.getElementById('accompaniment-row');
        if (!panel || !list) return;

        const names = {};
        (this.accompaniment || []).forEach(note => {
            const key = String(note.trackIndex === undefined || note.trackIndex === null
                ? (note.trackName || '0') : note.trackIndex);
            if (!names[key]) names[key] = note.trackName || key;
        });
        const keys = Object.keys(names);

        // Панель громкости видна всегда: мелодия и метроном нужны и без
        // сопровождения. Строку сопровождения и её дорожки показываем только
        // тогда, когда сопровождение в файле есть
        panel.hidden = false;
        if (row) row.hidden = keys.length === 0;
        list.hidden = keys.length === 0;
        if (master) master.value = String(Math.round(this.accompanimentVolume * 100));
        list.innerHTML = '';

        keys.forEach(key => {
            if (!this.accompanimentSettings[key]) this.accompanimentSettings[key] = { volume: 1, muted: false };
            const settings = this.accompanimentSettings[key];

            const trackRow = document.createElement('div');
            trackRow.className = settings.muted ? 'accompaniment-track muted' : 'accompaniment-track';

            const toggle = document.createElement('input');
            toggle.type = 'checkbox';
            toggle.checked = !settings.muted;
            toggle.title = t('setting.soundAccompaniment.hint');
            toggle.addEventListener('change', () => {
                settings.muted = !toggle.checked;
                // Выключенная дорожка сереет вместе со своим ползунком
                trackRow.classList.toggle('muted', settings.muted);
                if (this.melodyPlayer) this.melodyPlayer.setTrackMuted(key, settings.muted);
            });

            const label = document.createElement('span');
            label.className = 'accompaniment-name';
            label.textContent = names[key];

            const volume = document.createElement('input');
            volume.type = 'range';
            volume.min = '0';
            volume.max = '100';
            volume.value = String(Math.round(settings.volume * 100));
            volume.addEventListener('input', () => {
                settings.volume = Number(volume.value) / 100;
                if (this.melodyPlayer) this.melodyPlayer.setTrackVolume(key, settings.volume);
            });

            trackRow.appendChild(toggle);
            trackRow.appendChild(label);
            trackRow.appendChild(volume);
            list.appendChild(trackRow);
        });
    }

    // === Аудио-аккомпанемент ===
    // Берём музыкальный файл (mp3, wav, ogg) и играем его вместе с мелодией.
    // Своей сетки у файла нет, поэтому темп подгоняем по его длине

    hasAudioTrack() {
        return !!this.audioTrackBuffer;
    }

    // Сколько долей в мелодии: без пауз-сетки, это настоящие ноты
    melodyBeatsTotal() {
        return this.notes
            .filter(element => !element.gridRest)
            .reduce((sum, element) => sum + Playback.beatsOf(element), 0);
    }

    // === Настройки аудиодорожки ===
    // Сдвиг начала и конца в миллисекундах и скорость без смены высоты тона.
    // Живут в браузере отдельно от мелодии: это настройка файла, а не пьесы

    loadAudioSettings() {
        const read = (key, fallback) => {
            try {
                const value = Number(localStorage.getItem(STORAGE_PREFIX + key));
                return isFinite(value) && value !== 0 ? value : fallback;
            } catch (error) {
                return fallback;
            }
        };

        this.audioStartMs = this.clampAudioShift(read('saxophone-audio-start', 0));
        this.audioEndMs = this.clampAudioShift(read('saxophone-audio-end', 0));
        this.audioRate = Math.max(0.5, Math.min(1.5, read('saxophone-audio-rate', 1)));
        return this.audioSettings();
    }

    // === Разделы панели ===
    // Каждый раздел сворачивается по клику на заголовок; два значка вверху
    // разворачивают или сворачивают все сразу. Свёрнутые помнятся в браузере

    sectionIdOf(section) {
        const label = section.querySelector('h3 span[data-i18n]');
        return label ? label.getAttribute('data-i18n') : '';
    }

    loadSectionsCollapsed() {
        this.sectionsCollapsed = {};
        try {
            const raw = localStorage.getItem(STORAGE_PREFIX + 'saxophone-sidebar-sections');
            const saved = raw ? JSON.parse(raw) : [];
            if (Array.isArray(saved)) {
                saved.forEach(id => { if (id) this.sectionsCollapsed[id] = true; });
            }
        } catch (error) {
            this.sectionsCollapsed = {};
        }
        return this.sectionsCollapsed;
    }

    saveSectionsCollapsed() {
        try {
            localStorage.setItem(STORAGE_PREFIX + 'saxophone-sidebar-sections',
                JSON.stringify(Object.keys(this.sectionsCollapsed).filter(id => this.sectionsCollapsed[id])));
        } catch (error) {
            // Приватный режим: просто не запоминаем
        }
    }

    // Показать раздел свёрнутым или развёрнутым
    applySectionCollapsed(section, collapsed) {
        if (!section) return;
        section.classList.toggle('section-collapsed', !!collapsed);
    }

    // Привести все разделы к состоянию из this.sectionsCollapsed
    renderSectionsCollapsed() {
        document.querySelectorAll('.control-panel .control-section').forEach(section => {
            const id = this.sectionIdOf(section);
            this.applySectionCollapsed(section, !!this.sectionsCollapsed[id]);
        });
    }

    toggleSection(section) {
        const id = this.sectionIdOf(section);
        if (!id) return;
        const collapsed = !this.sectionsCollapsed[id];
        if (collapsed) this.sectionsCollapsed[id] = true;
        else delete this.sectionsCollapsed[id];
        this.applySectionCollapsed(section, collapsed);
        this.saveSectionsCollapsed();
    }

    // Развернуть или свернуть все разделы сразу
    setAllSectionsCollapsed(collapsed) {
        this.sectionsCollapsed = {};
        document.querySelectorAll('.control-panel .control-section').forEach(section => {
            const id = this.sectionIdOf(section);
            if (collapsed && id) this.sectionsCollapsed[id] = true;
            this.applySectionCollapsed(section, collapsed);
        });
        this.saveSectionsCollapsed();
        return collapsed;
    }

    // Клик по заголовку раздела сворачивает его
    bindSectionToggles() {
        document.querySelectorAll('.control-panel .control-section').forEach(section => {
            const header = section.querySelector('h3');
            if (!header || header.dataset.sectionBound) return;
            header.dataset.sectionBound = '1';
            header.addEventListener('click', (event) => {
                // Ссылки и кнопки внутри заголовка не должны его переключать
                if (event.target.closest('a, button')) return;
                this.toggleSection(section);
            });
        });
    }

    // === Свёрнутая панель ===
    // В узкой полоске остаются развернуть, играть и стоп: этого хватает,
    // чтобы играть в темпе, не занимая экран панелью

    loadSidebarCollapsed() {
        try {
            this.sidebarCollapsed =
                localStorage.getItem(STORAGE_PREFIX + 'saxophone-sidebar-collapsed') === '1';
        } catch (error) {
            this.sidebarCollapsed = false;
        }
        return this.sidebarCollapsed;
    }

    saveSidebarCollapsed() {
        try {
            localStorage.setItem(STORAGE_PREFIX + 'saxophone-sidebar-collapsed',
                this.sidebarCollapsed ? '1' : '0');
        } catch (error) {
            // Приватный режим: просто не запоминаем
        }
    }

    // silent - не пересобирать стан (звали из init, раскладка ещё впереди)
    applySidebarCollapsed(collapsed, silent = false) {
        this.sidebarCollapsed = !!collapsed;
        document.body.classList.toggle('sidebar-collapsed', this.sidebarCollapsed);

        this.syncRailButtons();
        this.updateRailTempo();

        if (!silent) {
            this.saveSidebarCollapsed();
            // Стан стал шире или уже: строки пересобираются
            this.relayout();
        }

        return this.sidebarCollapsed;
    }

    toggleSidebar() {
        return this.applySidebarCollapsed(!this.sidebarCollapsed);
    }

    // Кнопки играть и стоп в полоске повторяют состояние основных
    syncRailButtons() {
        const playing = !!(this.melodyPlayer && this.melodyPlayer.playing);
        const play = document.getElementById('btn-rail-play');
        const stop = document.getElementById('btn-rail-stop');
        // «Играть» доступна всегда: повторное нажатие начинает сначала
        if (play) play.disabled = false;
        if (stop) stop.disabled = !playing;
    }

    clampAudioShift(value) {
        const number = Math.round(Number(value) || 0);
        return Math.max(-60000, Math.min(60000, number));
    }

    audioSettings() {
        return {
            // Минус: запись начинается позже мелодии или доигрывает хвост
            startMs: this.clampAudioShift(this.audioStartMs),
            endMs: this.clampAudioShift(this.audioEndMs),
            rate: Math.max(0.5, Math.min(1.5, Number(this.audioRate) || 1))
        };
    }

    saveAudioSettings() {
        const settings = this.audioSettings();
        this.audioStartMs = settings.startMs;
        this.audioEndMs = settings.endMs;
        this.audioRate = settings.rate;

        try {
            localStorage.setItem(STORAGE_PREFIX + 'saxophone-audio-start', String(settings.startMs));
            localStorage.setItem(STORAGE_PREFIX + 'saxophone-audio-end', String(settings.endMs));
            localStorage.setItem(STORAGE_PREFIX + 'saxophone-audio-rate', String(settings.rate));
        } catch (error) {
            // Приватный режим: просто не запоминаем
        }

        this.renderAudioSettings();
        return settings;
    }

    // Поля в панели: значения из состояния
    renderAudioSettings() {
        const settings = this.audioSettings();
        const start = document.getElementById('audio-start');
        const end = document.getElementById('audio-end');
        const rate = document.getElementById('audio-rate');

        if (start) start.value = String(settings.startMs);
        if (end) end.value = String(settings.endMs);
        if (rate) rate.value = String(Math.round(settings.rate * 1000) / 10);

        // Сдвиг больше длительности файла бессмысленен
        const duration = this.audioTrackBuffer ? this.audioTrackBuffer.duration : 0;
        const limit = Math.max(60000, Math.round((duration || 60) * 1000));
        if (start) start.max = String(limit);
        if (end) end.max = String(limit);

        return settings;
    }

    // Поля поменяли: читаем, зажимаем, запоминаем
    readAudioSettingsFromFields() {
        const start = document.getElementById('audio-start');
        const end = document.getElementById('audio-end');
        const rate = document.getElementById('audio-rate');

        this.audioStartMs = start ? Number(start.value) || 0 : this.audioStartMs;
        this.audioEndMs = end ? Number(end.value) || 0 : this.audioEndMs;
        this.audioRate = rate ? (Number(rate.value) || 100) / 100 : this.audioRate;

        this.saveAudioSettings();

        // Уже играем - сообщаем плееру и перезапускаем с нового места
        if (this.melodyPlayer) {
            this.melodyPlayer.setAudioSettings(this.audioSettings());
        }
        return this.audioSettings();
    }

    // Сколько тактов занимает запись при текущем темпе: по этому числу
    // строится стан (см. applyAudioGrid). Темп задаёт пользователь,
    // а длина стана следует из длины записи
    audioMeasures() {
        if (!this.hasAudioTrack() || !this.audioTrackBuffer.duration) return 0;
        const measure = this.measureBeats() || 4;
        const beats = this.audioTrackBuffer.duration * this.tempo / 60;
        return Math.max(1, Math.round(beats / measure));
    }

    // Поставить дорожку: сюда приходит уже расшифрованный звук
    applyAudioTrack(buffer, name, url) {
        this.audioTrackBuffer = buffer || null;
        this.audioTrackName = name || '';
        if (url !== undefined) this.audioTrackUrl = url;
        if (!buffer) this.audioTrackUrl = null;

        if (this.melodyPlayer) {
            this.melodyPlayer.setAudioTrack(this.audioTrackBuffer, this.audioTrackName, {
                url: this.audioTrackUrl,
                duration: this.audioTrackBuffer ? this.audioTrackBuffer.duration : 0
            });
            this.melodyPlayer.setAudioSettings(this.audioSettings());
        }

        this.renderAudioAccompaniment();
        this.renderAccompanimentPanel();

        if (!buffer) {
            this.updateStatus(t('status.audioCleared'));
            return false;
        }

        // Темп остаётся тем, что выставлен: он задаёт, сколько тактов
        // записи соответствует. Стан подстраиваем под длину файла
        this.buildingGrid = true;
        this.applyAudioGrid();
        this.buildingGrid = false;

        this.updateStatus(t('status.audioLoaded', {
            name: this.audioTrackName,
            measures: this.audioMeasures(),
            tempo: this.tempo
        }));
        return true;
    }

    clearAudioTrack() {
        // Запись снята - её сетка тоже больше не нужна
        this.removeGridRests();
        this.relayout();
        if (!this.hasAudioTrack()) return false;
        this.applyAudioTrack(null, '');
        return true;
    }


    // Строка с названием файла, длительностью и темпом
    renderAudioAccompaniment() {
        const row = document.getElementById('audio-row');
        const nameNode = document.getElementById('audio-name');
        const clearButton = document.getElementById('btn-audio-clear');
        if (!row) return;

        const hasTrack = this.hasAudioTrack();
        row.hidden = !hasTrack;

        const tuning = document.getElementById('audio-tuning');
        if (tuning) tuning.hidden = !hasTrack;
        if (hasTrack) this.renderAudioSettings();

        if (clearButton) clearButton.disabled = !hasTrack;
        if (!hasTrack) {
            if (nameNode) nameNode.textContent = '';
            return;
        }

        if (nameNode) {
            nameNode.textContent = t('audio.info', {
                name: this.audioTrackName,
                seconds: Math.round(this.audioTrackBuffer.duration),
                measures: this.audioMeasures()
            });
        }
    }

    // Стан по длине записи: сколько при текущем темпе в неё влезает тактов,
    // столько и рисуем. Хвост заполняем паузами-сеткой: их можно снять
    // или пересчитать, а настоящие ноты не трогаются
    // Снять паузы-сетку: убираем и элементы, и их разметку. Просто вырезать
    // их из notes нельзя - узлы остались бы висеть на стане
    removeGridRests() {
        const grid = this.notes.filter(note => note.gridRest);
        grid.forEach(note => {
            if (note.element && note.element.remove) note.element.remove();
        });
        this.notes = this.notes.filter(note => !note.gridRest);
        return grid.length;
    }

    applyAudioGrid(silent = true) {
        // Прежнюю сетку убираем: она зависела от прежнего темпа и размера
        this.removeGridRests();

        if (!this.hasAudioTrack() || !this.audioTrackBuffer.duration) {
            if (!this.notes.length) this.relayout();
            return false;
        }

        const measure = this.measureBeats() || 4;
        const seconds = this.audioTrackBuffer.duration;
        const beats = seconds * this.tempo / 60;
        // Целое число тактов: сетка не должна обрываться на середине
        const measures = Math.max(1, Math.round(beats / measure));
        const target = measures * measure;

        let used = 0;
        this.notes.forEach(note => { used += this.elementBeats(note); });

        // Мелодия уже длиннее записи: не режем, просто не добавляем пауз
        if (used < target - 0.01) {
            let left = target - used;

            // Добиваем целыми паузами, остаток - тем, что короче
            while (left > 0.01) {
                const options = [4, 2, 1].filter(value => value <= left + 1e-6);
                const duration = options.length ? options[0] : (left >= 0.5 ? 1 : 2);
                const beatsLeft = Math.min(duration, left);

                const rest = this.addRest(null, { silent: true });
                const element = this.notes[this.notes.length - 1];
                if (!element) break;

                // addRest берёт длительность у предыдущего элемента -
                // ставим нужную и помечаем паузу как часть сетки
                this.setElementDuration(element, duration <= 1 ? 4 : duration, {
                    silent: true, history: false
                });
                element.gridRest = true;
                element.beats = beatsLeft;
                left -= beatsLeft;
            }
        }

        if (!silent) this.scheduleAutosave();
        this.relayout();
        return true;
    }

    // Чтение файла: расшифровка звука асинхронная
    loadAudioTrackFile(file) {
        if (!file) return Promise.resolve(false);

        const player = this.melodyPlayer;
        const ctx = player.ensureContext();
        if (!ctx || typeof ctx.decodeAudioData !== 'function') {
            this.updateStatus(t('status.noAudio'));
            return Promise.resolve(false);
        }

        return file.arrayBuffer().then(bytes => {
            // Ссылку на файл делаем ДО расшифровки и из копии байтов:
            // decodeAudioData забирает буфер себе, и Blob из него вышел бы
            // пустым. Ссылка нужна для <audio>: только он умеет менять
            // скорость с сохранением высоты тона
            let url = null;
            try {
                const copy = bytes.slice(0);
                url = URL.createObjectURL(new Blob([copy], { type: file.type || 'audio/mpeg' }));
            } catch (error) {
                url = null;
            }

            return new Promise((resolve, reject) => {
                const promise = ctx.decodeAudioData(bytes, resolve, reject);
                if (promise && typeof promise.then === 'function') promise.then(resolve, reject);
            }).then(audioBuffer => {
                if (this.audioTrackUrl) {
                    try { URL.revokeObjectURL(this.audioTrackUrl); } catch (error) { /* уже отозван */ }
                }
                this.audioTrackUrl = url;

                this.applyAudioTrack(audioBuffer, file.name, url);
                return true;
            });
        }).catch(error => {
            this.updateStatus(t('status.audioFailed', { message: error && error.message || error }));
            return false;
        });
    }

    syncPresetHighlight() {
        // Общая громкость сопровождения и построение панели дорожек.
        // Единичный обработчик: при повторной инициализации addEventListener
        // накапливался, и одно движение ползунка применялось несколько раз
        const accompanimentVolume = document.getElementById('accompaniment-volume');
        if (accompanimentVolume) {
            accompanimentVolume.oninput = () => {
                staffManager.accompanimentVolume = Number(accompanimentVolume.value) / 100;
                if (staffManager.melodyPlayer) {
                    staffManager.melodyPlayer.setAccompanimentVolume(staffManager.accompanimentVolume);
                }
            };
        }
        // Громкость основной линии: доступна всегда, сопровождения может и не быть
        const mainVolume = document.getElementById('main-volume');
        if (mainVolume) {
            mainVolume.value = String(Math.round(staffManager.mainVolume * 100));
            mainVolume.oninput = () => {
                staffManager.mainVolume = Number(mainVolume.value) / 100;
                if (staffManager.melodyPlayer) {
                    staffManager.melodyPlayer.setMainVolume(staffManager.mainVolume);
                }
                staffManager.scheduleAutosave();
            };
        }
        // Сдвиг только сопровождения: общий сдвиг двигает и его тоже
        const accShiftInput = document.getElementById('accompaniment-shift');
        const applyAccShift = (value) => {
            staffManager.setAccompanimentShift(value);
            staffManager.scheduleAutosave();
        };
        // Единичные обработчики вместо addEventListener: при повторной
        // инициализации их накапливалось несколько, и шаг выходил в три пункта
        if (accShiftInput) {
            accShiftInput.onchange = () => applyAccShift(accShiftInput.value);
        }
        const accMinus = document.getElementById('btn-acc-shift-minus');
        if (accMinus) {
            accMinus.onclick = () => applyAccShift(Number(staffManager.accompanimentShift) - 1);
        }
        const accPlus = document.getElementById('btn-acc-shift-plus');
        if (accPlus) {
            accPlus.onclick = () => applyAccShift(Number(staffManager.accompanimentShift) + 1);
        }

        staffManager.renderAccompanimentPanel();

        document.querySelectorAll('.btn-preset').forEach(button => {
            const same = Number(button.getAttribute('data-app-shift')) === this.appSoundShift &&
                Number(button.getAttribute('data-sax-shift')) === this.saxShift &&
                (button.getAttribute('data-sounding') === '1') === !!this.soundingNames;

            button.classList.toggle('active', same);
        });
    }

    // Пресет просто выставляет значения тонкой настройки
    applyPreset(button) {
        if (!button) return;

        this.appSoundShift = this.clampShift(button.getAttribute('data-app-shift'));
        this.saxShift = this.clampShift(button.getAttribute('data-sax-shift'));
        this.soundingNames = button.getAttribute('data-sounding') === '1';

        this.afterShiftChange();
    }

    // Наглядная строка: что играет приложение и что звучит у саксофона
    updateInstrumentExample() {
        const example = document.getElementById('instrument-example');
        if (!example) return;

        const fingering = this.fingeringFor('C4');
        const appNote = Playback.transposeNoteName('C4', this.appSoundShift);
        const saxNote = Playback.transposeNoteName(
            fingering ? fingering.displayName : 'C4', this.saxShift);

        example.textContent = t('instrument.example', { app: appNote, sax: saxNote });
    }

    // Свёрнутая тонкая настройка: положение запоминаем между запусками
    toggleFineBlock(open) {
        const body = document.getElementById('fine-body');
        const head = document.getElementById('fine-toggle');
        if (!body) return;

        const shouldOpen = (open === undefined) ? body.hidden : !!open;

        body.hidden = !shouldOpen;
        if (head) head.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');

        try {
            localStorage.setItem('sax-fine-open', shouldOpen ? '1' : '0');
        } catch (error) {
            // Приватный режим: просто не запоминаем
        }
    }

    restoreFineBlock() {
        let stored = null;
        try { stored = localStorage.getItem('sax-fine-open'); } catch (error) { stored = null; }

        this.toggleFineBlock(stored === '1');
    }
    setTempo(value) {
        const parsed = parseInt(value, 10);
        const tempo = Math.min(240, Math.max(30, parsed || 80));
        const changed = this.tempo !== tempo;
        this.tempo = tempo;
        
        const input = document.getElementById('tempo-input');
        if (input && parseInt(input.value, 10) !== tempo) input.value = tempo;

        // В свёрнутой полоске видно текущий темп
        this.updateRailTempo();

        // При загруженной записи стан подгоняется под её длину: в другой темп
        // влезает другое число тактов, и сетка пересчитывается
        if (changed && this.hasAudioTrack() && !this.buildingGrid) {
            this.buildingGrid = true;
            const wasPlaying = this.melodyPlayer && this.melodyPlayer.playing;
            const current = wasPlaying && this.melodyPlayer.timeline
                ? this.melodyPlayer.timeline[this.melodyPlayer.timelineIndex || 0]
                : null;

            this.applyAudioGrid();

            // Игру перезапускаем с текущего места: список нот изменился
            if (wasPlaying && typeof this.playFromElement === 'function') {
                this.playFromElement(current && current.element ? current.element : this.notes[0]);
            }
            this.buildingGrid = false;
            return tempo;
        }

        // Темп меняется сразу и во время игры: остаток мелодии ставится
        // заново с новым темпом, сопровождение продолжает с текущего места
        if (changed && this.melodyPlayer && this.melodyPlayer.playing) {
            this.melodyPlayer.replan({ tempo: tempo });
        }
        
        return tempo;
    }
    
    loadFromLocalStorage() {
        try {
            const dataStr = localStorage.getItem(STORAGE_KEY);
            if (!dataStr) {
                this.updateStatus(t('status.noSavedMelody'));
                return false;
            }
            
            const data = JSON.parse(dataStr);
            // Восстановление последней мелодии при запуске - не действие
            // пользователя, поэтому в историю отката его не пишем: иначе
            // первый же откат вернул бы пустой стан и все ноты пропали бы
            this.restoring = true;
            this.applyMelody(data);
            this.restoring = false;

            // Сдвиги приходят из автосохранения. Раньше они применялись к звуку,
            // но не выводились в поля: получалось «в полях нули, а звучит сдвинуто».
            // Теперь после восстановления поля и подсветка пресетов синхронизируются
            // applyMelody начинается с clearAllNotes, а тот сбрасывает
            // сопровождение: возвращаем его обратно из сохранения
            this.accompaniment = Array.isArray(data.accompaniment) ? data.accompaniment : [];
            this.accompanimentSettings = data.accompanimentSettings || {};
            // Фрагмент хранится номерами нот: после восстановления
            // у элементов новые идентификаторы, и номера снова дают отметки
            const savedFragment = data.fragment;
            if (savedFragment && Number.isInteger(savedFragment.start) && Number.isInteger(savedFragment.end)) {
                const startNote = this.notes[savedFragment.start];
                const endNote = this.notes[savedFragment.end];
                this.fragmentStartId = startNote ? startNote.id : null;
                this.fragmentEndId = endNote ? endNote.id : null;
            } else {
                this.fragmentStartId = null;
                this.fragmentEndId = null;
            }
            this.updateFragmentInfo();
            this.updateFragmentButtons();
            this.applyFragmentMarks();
            this.mainVolume = typeof data.mainVolume === 'number' ? data.mainVolume : 1;
            this.mainMuted = !!data.mainMuted;
            this.accompanimentMuted = !!data.accompanimentMuted;
            // Блок громкости открыт или закрыт - так, как его оставили
            if (data.volumePanelOpen !== undefined) {
                const volumePanel = document.getElementById('accompaniment-panel');
                if (volumePanel) volumePanel.open = !!data.volumePanelOpen;
            }
            this.applySoundButtons();
            this.accompanimentVolume = typeof data.accompanimentVolume === 'number'
                ? data.accompanimentVolume : 1;
            this.accompanimentShift = typeof data.accompanimentShift === 'number'
                ? data.accompanimentShift : 0;
            this.accompanimentShiftLinked = data.accompanimentShiftLinked !== false;
            // Сдвиг «все вверх/вниз» прежней сессии: мелодия сохранена уже
            // транспонированной, и сопровождению нужен тот же сдвиг
            this.allTransposeShift = Number(data.allTransposeShift) || 0;
            const mainVolumeField = document.getElementById('main-volume');
            if (mainVolumeField) mainVolumeField.value = String(Math.round(this.mainVolume * 100));
            const accShiftField = document.getElementById('accompaniment-shift');
            if (accShiftField) accShiftField.value = String(this.accompanimentShift);
            const accVolumeField = document.getElementById('accompaniment-volume');
            if (accVolumeField) accVolumeField.value = String(Math.round(this.accompanimentVolume * 100));
            if (this.melodyPlayer) {
                this.melodyPlayer.setMainVolume(this.mainVolume);
                this.melodyPlayer.setAccompanimentVolume(this.accompanimentVolume);
                this.melodyPlayer.setAccompanimentTranspose(
                    this.accompanimentShift + this.allTransposeShift);
            }
            this.renderAccompanimentPanel();

            if (this.afterShiftChange) this.afterShiftChange();
            if (typeof this.syncPresetHighlight === 'function') this.syncPresetHighlight();
            if (typeof this.updateInstrumentExample === 'function') this.updateInstrumentExample();
            
            const savedAt = data.timestamp ? new Date(data.timestamp) : null;
            const when = savedAt && !isNaN(savedAt.getTime())
                ? savedAt.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
                : '';
            
            this.updateStatus(when ? t('status.lastMelody', { when: when }) : t('status.lastMelodyPlain'));
            return true;
        } catch (error) {
            this.updateStatus(t('status.loadError', { message: error.message }));
            return false;
        }
    }
    
    // === Печать и PDF ===
    // Печатает браузер: в окне печати можно выбрать принтер или «Сохранить
    // как PDF». Заголовок правится в окне перед печатью, аппликатуры
    // печатаются, если они показаны на экране

    // Заголовок по умолчанию: имя открытого файла или просто «Ноты»
    printTitleDefault() {
        // Прошлый заголовок помним: чаще всего печатают одну и ту же вещь
        const saved = this.savedPrintTitle();
        if (saved) return saved;

        const name = this.currentFileName || '';
        const base = name.replace(/\.[^.]+$/, '');
        return base || t('print.defaultTitle');
    }

    // Запомненный заголовок печати: живёт в браузере между запусками
    savedPrintTitle() {
        try {
            return localStorage.getItem(STORAGE_PREFIX + 'saxophone-print-title') || '';
        } catch (error) {
            return '';
        }
    }

    rememberPrintTitle(title) {
        const value = String(title || '').trim();
        try {
            if (value) localStorage.setItem(STORAGE_PREFIX + 'saxophone-print-title', value);
        } catch (error) {
            // Приватный режим: просто не запоминаем
        }
    }

    // Подпись под заголовком: размер, темп и сдвиг инструмента
    printMetaText() {
        const shift = Number(this.saxShift) || 0;
        const shiftText = shift > 0 ? '+' + shift : String(shift);

        return t('print.meta', {
            signature: this.timeSignature,
            tempo: this.tempo,
            shift: shiftText
        });
    }

    // Запомненный способ переноса строк
    savedPrintWrap() {
        try {
            const value = localStorage.getItem(STORAGE_PREFIX + 'saxophone-print-wrap');
            return value === 'notes' ? 'notes' : 'measures';
        } catch (error) {
            return 'measures';
        }
    }

    // Запомненный масштаб печати (в процентах)
    savedPrintScale() {
        try {
            const raw = Number(localStorage.getItem(STORAGE_PREFIX + 'saxophone-print-scale'));
            return this.clampPrintScale(raw || 100) / 100;
        } catch (error) {
            return 1;
        }
    }

    clampPrintScale(percent) {
        const value = Number(percent) || 100;
        return Math.min(150, Math.max(50, Math.round(value)));
    }

    rememberPrintScale(percent) {
        const value = this.clampPrintScale(percent);
        this.printScale = value / 100;
        try {
            localStorage.setItem(STORAGE_PREFIX + 'saxophone-print-scale', String(value));
        } catch (error) {
            // Приватный режим: просто не запоминаем
        }
        return value;
    }

    rememberPrintWrap(value) {
        const wrap = value === 'notes' ? 'notes' : 'measures';
        this.printWrap = wrap;
        try {
            localStorage.setItem(STORAGE_PREFIX + 'saxophone-print-wrap', wrap);
        } catch (error) {
            // Приватный режим: просто не запоминаем
        }
        return wrap;
    }

    openPrintDialog() {
        if (!this.notes.length) {
            this.updateStatus(t('status.addNotesFirst'));
            return false;
        }

        const modal = document.getElementById('print-modal');
        const input = document.getElementById('print-title-input');
        const fingerings = document.getElementById('print-fingerings');
        const names = document.getElementById('print-names');
        if (!modal) return false;

        if (input) input.value = this.printTitleDefault();

        // Размер и темп видны сразу: они печатаются рядом с заголовком
        const meta = document.getElementById('print-dialog-meta');
        if (meta) meta.textContent = this.printMetaText();

        const wrapSelect = document.getElementById('print-wrap');
        if (wrapSelect) wrapSelect.value = this.printWrap;

        const scaleField = document.getElementById('print-scale');
        if (scaleField) scaleField.value = String(Math.round(this.printScale * 100));

        // Галочки повторяют то, что сейчас на экране
        if (fingerings) fingerings.checked = !!this.showFingerings;
        if (names) names.checked = !!this.showNoteNames;

        modal.hidden = false;
        if (input) {
            input.focus();
            input.select();
        }
        return true;
    }

    closePrintDialog() {
        const modal = document.getElementById('print-modal');
        if (modal) modal.hidden = true;
    }

    // Перед печатью стан перекладывается под ширину листа: иначе строки
    // посчитаны под экран, и браузер сжимает их целиком - знаки мельчают
    beforePrint() {
        if (this.printLayout) return;
        this.printLayout = true;

        // Ширину листа задаём прямо в пикселях: раскладка меряет
        // контейнер, а он на экране ещё экранной ширины
        this.applyPageWidth();

        this.printScrollLeft = this.scrollLeftNow || 0;
        document.body.classList.add('print-layout');

        // Пересчитываем строки под ширину бумаги и в масштабе 1: так
        // на строке помещается несколько тактов, а знаки крупные
        this.relayout();
        this.prepareClefsForPrint();
    }

    afterPrint() {
        if (!this.printLayout) return;
        this.printLayout = false;
        document.body.classList.remove('print-layout');
        this.restorePageWidth();
        this.restoreClefsAfterPrint();
        this.relayout();
    }

    // Ширина рабочей области под А4: 210 мм минус поля по 10 мм, при 96 dpi
    printPageWidth() {
        return Math.round((210 - 20) / 25.4 * 96);
    }

    applyPageWidth() {
        const width = this.printPageWidth() + 'px';
        const main = document.querySelector('.main-content');
        const area = document.querySelector('.staff-area');

        if (main) {
            this.pageMainWidth = main.style.width;
            this.pageMainPadding = main.style.padding;
            main.style.width = width;
            main.style.padding = '0';
        }
        if (area) {
            this.pageAreaWidth = area.style.width;
            this.pageAreaFlex = area.style.flex;
            area.style.width = width;
            area.style.flex = 'none';
        }
    }

    restorePageWidth() {
        const main = document.querySelector('.main-content');
        const area = document.querySelector('.staff-area');

        if (main) {
            main.style.width = this.pageMainWidth || '';
            main.style.padding = this.pageMainPadding || '';
        }
        if (area) {
            area.style.width = this.pageAreaWidth || '';
            area.style.flex = this.pageAreaFlex || '';
        }
    }

    // Скрипичный ключ знаком U+1D11E. На экране он рисуется шрифтом, но
    // в PDF браузер этот знак иногда теряет (глиф из дополнительной
    // плоскости Unicode не попадает в файл) и ключ пропадает. Поэтому
    // перед печатью рисуем его в canvas и подставляем картинкой
    prepareClefsForPrint() {
        const clefs = Array.from(document.querySelectorAll('.staff-clef'));
        clefs.forEach(clef => {
            if (clef.dataset.printImage) return;

            try {
                const style = window.getComputedStyle(clef);
                const fontSize = parseFloat(style.fontSize) || 116;
                const glyph = clef.textContent;
                const probe = document.createElement('canvas').getContext('2d');
                probe.font = style.font;
                const metrics = probe.measureText(glyph);

                // Метрики чернил: по ним картинка встанет ровно туда, где
                // стоял глиф. При line-height: 1 базовая линия лежит на
                // 0.915em от верха строки
                const ascent = metrics.actualBoundingBoxAscent || fontSize * 0.8;
                const descent = metrics.actualBoundingBoxDescent || fontSize * 0.23;
                const left = metrics.actualBoundingBoxLeft || 0;
                const right = metrics.actualBoundingBoxRight || metrics.width;

                const inkWidth = Math.max(1, Math.ceil(left + right) + 2);
                const inkHeight = Math.max(1, Math.ceil(ascent + descent) + 2);
                const dpr = 3;

                const canvas = document.createElement('canvas');
                canvas.width = inkWidth * dpr;
                canvas.height = inkHeight * dpr;

                const context = canvas.getContext('2d');
                context.scale(dpr, dpr);
                context.font = style.font;
                context.fillStyle = '#000000';
                context.textBaseline = 'alphabetic';
                context.fillText(glyph, left + 1, ascent + 1);

                // Сдвигаем верх картинки туда, где начинались чернила
                const top = parseFloat(style.top) || 0;
                const inkTop = top + fontSize * 0.915 - ascent;

                clef.dataset.printImage = canvas.toDataURL('image/png');
                clef.dataset.printText = glyph;
                clef.dataset.printWidth = String(inkWidth);
                clef.dataset.printHeight = String(inkHeight);
                clef.dataset.printTop = style.top;
                clef.textContent = '';
                clef.style.width = inkWidth + 'px';
                clef.style.height = inkHeight + 'px';
                clef.style.top = inkTop + 'px';
                clef.style.backgroundImage = 'url(' + clef.dataset.printImage + ')';
                clef.style.backgroundSize = '100% 100%';
                clef.style.backgroundRepeat = 'no-repeat';
            } catch (error) {
                // Не вышло - печатаем как есть, шрифтом
            }
        });
    }

    restoreClefsAfterPrint() {
        document.querySelectorAll('.staff-clef').forEach(clef => {
            if (!clef.dataset.printImage) return;
            clef.textContent = clef.dataset.printText || '\uD834\uDD1E';
            clef.style.backgroundImage = '';
            clef.style.width = '';
            clef.style.height = '';
            clef.style.lineHeight = '';
            clef.style.top = clef.dataset.printTop || '';
            delete clef.dataset.printImage;
            delete clef.dataset.printText;
            delete clef.dataset.printWidth;
            delete clef.dataset.printHeight;
        });
    }

    // Готовим стан к бумаге и зовём окно печати
    printNow() {
        const input = document.getElementById('print-title-input');
        const fingerings = document.getElementById('print-fingerings');
        const title = (input && input.value.trim()) || this.printTitleDefault();

        const titleNode = document.getElementById('print-title');
        if (titleNode) titleNode.textContent = title;

        // Рядом с названием - размер и темп
        const metaNode = document.getElementById('print-meta');
        if (metaNode) metaNode.textContent = this.printMetaText();

        // Заголовок и способ переноса запоминаем: в следующий раз подставятся сами
        this.rememberPrintTitle(title);

        const wrapSelect = document.getElementById('print-wrap');
        this.rememberPrintWrap(wrapSelect ? wrapSelect.value : this.printWrap);

        const scaleField = document.getElementById('print-scale');
        this.rememberPrintScale(scaleField ? scaleField.value : this.printScale * 100);

        // Аппликатуры и названия нот на бумаге: по галочкам, а не по тому,
        // что видно сейчас
        const withFingerings = fingerings ? fingerings.checked : !!this.showFingerings;
        document.body.classList.toggle('print-with-fingerings', withFingerings);

        const names = document.getElementById('print-names');
        const withNames = names ? names.checked : !!this.showNoteNames;
        document.body.classList.toggle('print-with-names', withNames);

        this.closePrintDialog();

        // Кладём на бумагу только стан: остальное скрыто стилями печати.
        // Стан перекладываем под лист здесь же: событие beforeprint есть
        // не всегда, а без него строки остаются экранными
        this.updateStatus(t('status.printing'));
        this.beforePrint();
        window.print();
        return true;
    }

    // Сохранение в MusicXML: формат обмена, его читают MuseScore, Sibelius,
    // Audiveris. Наше состояние уходит в расширения sax-fingering-*
    saveMusicXmlFile() {
        if (!this.notes.length) return false;
        if (typeof MusicXml === 'undefined') return false;

        const footer = document.querySelector('.app-version');
        const version = footer ? footer.textContent.replace(/^v/, '') : '';

        const xml = MusicXml.build({
            tempo: this.tempo,
            timeSignature: this.timeSignature,
            settings: {
                appSoundShift: this.appSoundShift,
                saxShift: this.saxShift,
                soundingNames: this.soundingNames,
                keyFifths: this.keyFifths,
                // Темп едет в файл и в стандартном <sound tempo>,
                // и в расширениях: при открытии вернётся сохранённый
                tempo: this.tempo,
                // Партии сопровождения пишутся уже в звучащей высоте: сдвиг
                // вложен в сами ноты, поэтому в настройках остаётся 0.
                // Иначе при открытии файла сдвиг применился бы второй раз
                accompanimentShift: 0,
                accompanimentShiftLinked: false
            },
            meta: {
                model: 1,
                version: version,
                fingeringSet: (typeof FINGERING_SET_ID !== 'undefined') ? FINGERING_SET_ID : ''
            },
            // Паузы-сетка по длине записи в файл не идут
            elements: this.notes.filter(note => !note.gridRest),
            // Сопровождение - отдельными партиями, в той высоте, в какой звучит
            parts: this.accompanimentTracksForExport().map(track => ({
                name: track.name,
                notes: track.notes
            }))
        });

        const blob = new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'melody.musicxml';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);

        this.updateStatus(t('status.savedMusicXml', {
            parts: 1 + this.accompanimentTracksForExport().length
        }));
        this.scheduleAutosave();
        return true;
    }

    saveToFile() {
        try {
            const data = this.serializeMelody();
            const dataStr = JSON.stringify(data, null, 2);
            const blob = new Blob([dataStr], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            
            const a = document.createElement('a');
            a.href = url;
            a.download = 'saxophone-fullrange-' + new Date().toISOString().slice(0, 10) + '.json';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            
            this.updateStatus(t('status.melodySaved'));
            return true;
        } catch (error) {
            this.updateStatus(t('status.saveError', { message: error.message }));
            return false;
        }
    }
    
    // Раскладка мелодии по времени для выгрузки в MIDI. Репетиции
    // разворачиваются так же, как при проигрывании, а паузы просто
    // сдвигают время: в MIDI пауза - это отсутствие звука.
    midiExportNotes() {
        const sequence = Playback.buildSequence(this.notes);
        const result = [];
        let beat = 0;
        
        sequence.forEach((element, index) => {
            const beats = Playback.beatsOf(element);
            const previous = index > 0 ? sequence[index - 1] : null;

            // Связанные лигой ноты в MIDI одним звуком: второй ноты нет,
            // первый звук просто продлевается
            const continuesTie = previous && previous.tiedToNext && !previous.isRest &&
                !element.isRest && previous.noteName === element.noteName;

            if (continuesTie && result.length) {
                result[result.length - 1].beats += beats;
            } else if (!element.isRest) {
                const midi = Midi.nameToMidi(element.noteName || element.displayName);
                if (midi !== null) {
                    // В MIDI уходит звучащая высота, а не написанная
                    result.push({
                        midi: midi + this.soundSemitones(),
                        startBeat: beat,
                        beats: beats
                    });
                }
            }

            beat += beats;
        });
        
        return result;
    }
    
    // Сохранение в MIDI: набранное на планшете можно забрать в другую
    // музыкальную программу. Аппликатур в файле нет - MIDI их не хранит,
    // записываются только высота, длительность и темп.
    saveMidiFile() {
        try {
            if (!this.notes.length) {
                this.updateStatus(t('status.exportEmpty'));
                return false;
            }
            
            const notes = this.midiExportNotes();
            if (!notes.length) {
                this.updateStatus(t('status.exportEmpty'));
                return false;
            }
            
            // Мелодия и сопровождение идут отдельными дорожками: иначе
            // сохранённый файл терял всё, что было под мелодией
            const accompaniment = this.accompanimentTracksForExport();
            const tracks = [{
                name: 'Saxophone',
                notes: notes,
                channel: 0
            }].concat(accompaniment.map(track => ({
                name: track.name,
                notes: track.notes,
                drum: track.drum,
                volume: track.volume
            })));

            const bytes = Midi.build({
                tracks: tracks.length > 1 ? tracks : null,
                notes: notes,
                tempo: this.tempo,
                timeSignature: this.timeSignature
            });
            
            const blob = new Blob([new Uint8Array(bytes)], { type: 'audio/midi' });
            const url = URL.createObjectURL(blob);
            
            const a = document.createElement('a');
            a.href = url;
            a.download = 'saxophone-fullrange-' + new Date().toISOString().slice(0, 10) + '.mid';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            
            this.updateStatus(t('status.midiSaved', {
                count: notes.length,
                tracks: 1 + accompaniment.length
            }));
            return true;
        } catch (error) {
            this.updateStatus(t('status.saveError', { message: error.message }));
            return false;
        }
    }
    
    // Дорожки сопровождения для сохранения: сгруппированы по дорожкам
    // исходного файла и сдвинуты так, как звучат сейчас (сдвиг сопровождения
    // плюс «все вверх/вниз»). Темп и сдвиги уходят в файл вместе с ними
    accompanimentTracksForExport() {
        const shift = (Number(this.accompanimentShift) || 0) + (Number(this.allTransposeShift) || 0);
        const groups = new Map();

        (this.accompaniment || []).forEach(note => {
            const key = String(note.trackIndex === undefined || note.trackIndex === null
                ? (note.trackName || '0') : note.trackIndex);
            if (!groups.has(key)) {
                groups.set(key, {
                    key: key,
                    name: note.trackName || t('midi.track', { n: groups.size + 1 }),
                    drum: !!note.drum,
                    notes: []
                });
            }

            const group = groups.get(key);
            const settings = this.accompanimentSettings ? this.accompanimentSettings[key] : null;
            if (settings && settings.muted) {
                // Выключенная дорожка остаётся в файле тихой: громкость 0
                group.volume = 0;
            } else if (settings && typeof settings.volume === 'number') {
                group.volume = settings.volume;
            }

            group.notes.push({
                midi: Math.max(0, Math.min(127, Math.round(note.midi + shift))),
                startBeat: note.startBeat || 0,
                beats: note.beats || 1
            });
        });

        return Array.from(groups.values());
    }

    // Имя открытого файла в подвале: видно, с чем работаешь
    setCurrentFile(name, size) {
        this.currentFileName = name || '';
        const label = document.getElementById('current-file');
        if (!label) return;
        if (this.currentFileName) {
            let text = t('footer.file', { name: this.currentFileName });
            // Полный путь браузер не отдаёт: из файла доступны имя и размер
            if (size) text += ' · ' + this.formatFileSize(size);
            label.textContent = text;
            label.hidden = false;
        } else {
            label.textContent = '';
            label.hidden = true;
        }
    }

    formatFileSize(bytes) {
        const value = Number(bytes) || 0;
        if (value < 1024) return value + ' Б';
        if (value < 1024 * 1024) return (value / 1024).toFixed(1).replace('.', ',') + ' КБ';
        return (value / (1024 * 1024)).toFixed(1).replace('.', ',') + ' МБ';
    }

    // Одна кнопка «Открыть»: формат определяем по имени файла
    loadFromFile(file) {
        const name = (file && file.name ? file.name : '').toLowerCase();
        this.setCurrentFile(file && file.name ? file.name : '', file ? file.size : 0);

        if (/\.(mid|midi)$/.test(name)) return this.readMidiFile(file);
        if (/\.mxl$/.test(name)) return this.loadPackedMusicXml(file);
        if (/\.(musicxml|xml)$/.test(name)) return this.loadMusicXmlText(file);

        // Всё остальное - старый формат приложения, обратная совместимость
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            
            reader.onload = (e) => {
                try {
                    this.applyMelody(JSON.parse(e.target.result));
                    this.updateStatus(t('status.melodyLoaded'));
                    this.scheduleAutosave();
                    resolve(true);
                } catch (error) {
                    this.updateStatus(t('status.fileLoadError', { message: error.message }));
                    reject(error);
                }
            };
            
            reader.onerror = () => {
                this.updateStatus(t('status.fileReadError'));
                reject(new Error('Ошибка чтения файла'));
            };
            
            reader.readAsText(file);
        });
    }

    // MusicXML обычным текстом
    loadMusicXmlText(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                try {
                    // Через выбор партии: если инструментов несколько, спросим
                    this.openMusicXml(String(e.target.result)).then(resolve);
                } catch (error) {
                    this.updateStatus(t('status.fileLoadError', { message: error.message }));
                    reject(error);
                }
            };
            reader.onerror = () => {
                this.updateStatus(t('status.fileReadError'));
                reject(new Error('Ошибка чтения файла'));
            };
            reader.readAsText(file);
        });
    }

    // MusicXML в архиве .mxl - так его отдаёт Audiveris
    loadPackedMusicXml(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = async (e) => {
                try {
                    const xml = await this.unzipMusicXml(new Uint8Array(e.target.result));
                    this.openMusicXml(xml).then(resolve);
                } catch (error) {
                    this.updateStatus(t('status.fileLoadError', { message: error.message }));
                    reject(error);
                }
            };
            reader.onerror = () => {
                this.updateStatus(t('status.fileReadError'));
                reject(new Error('Ошибка чтения файла'));
            };
            reader.readAsArrayBuffer(file);
        });
    }

    // .mxl это обычный zip. Разбираем сами: браузер умеет распаковывать
    // поток сжатия, поэтому сторонняя библиотека не нужна
    async unzipMusicXml(bytes) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const decoder = new TextDecoder('utf-8');

        // Оглавление архива ищем с конца. Настоящие размеры записаны именно
        // в нём: в локальных заголовках многие архивы держат нули и признак
        // того, что размеры лежат после данных (флаг 0x0008)
        let eocd = -1;
        for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 66000; i--) {
            if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
        }
        if (eocd < 0) throw new Error('это не архив .mxl');

        const entryCount = view.getUint16(eocd + 10, true);
        let pointer = view.getUint32(eocd + 16, true);
        let best = null;

        for (let n = 0; n < entryCount; n++) {
            if (pointer + 46 > bytes.length) break;
            if (view.getUint32(pointer, true) !== 0x02014b50) break;

            const method = view.getUint16(pointer + 10, true);
            const compressedSize = view.getUint32(pointer + 20, true);
            const nameLength = view.getUint16(pointer + 28, true);
            const extraLength = view.getUint16(pointer + 30, true);
            const commentLength = view.getUint16(pointer + 32, true);
            const localOffset = view.getUint32(pointer + 42, true);
            const entryName = decoder.decode(bytes.subarray(pointer + 46, pointer + 46 + nameLength));

            pointer += 46 + nameLength + extraLength + commentLength;

            // Служебный container.xml не нужен: в нём только указатель на партию
            if (!/\.xml$/i.test(entryName) || /container\.xml$/i.test(entryName)) continue;
            if (!compressedSize) continue;

            // Данные начинаются сразу после локального заголовка
            const localNameLength = view.getUint16(localOffset + 26, true);
            const localExtraLength = view.getUint16(localOffset + 28, true);
            const dataStart = localOffset + 30 + localNameLength + localExtraLength;
            const chunk = bytes.subarray(dataStart, dataStart + compressedSize);

            let text;
            if (method === 0) {
                text = decoder.decode(chunk);
            } else {
                if (typeof DecompressionStream === 'undefined') {
                    throw new Error('браузер не умеет распаковывать архивы');
                }
                const stream = new Blob([chunk]).stream()
                    .pipeThrough(new DecompressionStream('deflate-raw'));
                text = await new Response(stream).text();
            }

            // Партия лежит в самом крупном xml архива
            if (!best || text.length > best.length) best = text;
        }

        if (!best) throw new Error('в архиве нет MusicXML');
        return best;
    }
    // Аккомпанемент: ноты невыбранных партий. Играются в концертной высоте:
    // партии транспонирующих инструментов записаны в письменной, а <transpose>
    // говорит, на сколько такая партия звучит выше написанного
    buildAccompaniment(text, chosenId) {
        if (typeof MusicXml === 'undefined' || !MusicXml.listParts || !MusicXml.parsePart) return [];
        const parts = MusicXml.listParts(text);
        if (parts.length <= 1) return [];

        const notes = [];
        parts.forEach(part => {
            if (part.id === chosenId) return;

            // Разбор для сопровождения, а не для стана: нужны все голоса и
            // настоящие позиции. Прежний разбор шёл по длительностям подряд и
            // не видел <backup>, поэтому время всех голосов кроме главного
            // терялось и партия кончалась раньше конца пьесы
            const read = MusicXml.parsePart(text, part.id);

            // Ударные: партия барабанов. Без пометки её ноты играются как
            // звуковысотные и превращают сопровождение в кашу
            const isDrums = read.percussion ||
                /drum|percussion|ударн|барабан/i.test(part.name || '');

            read.notes.forEach(note => {
                notes.push({
                    midi: note.midi,
                    startBeat: note.startBeat,
                    beats: note.beats,
                    drum: isDrums,
                    trackIndex: part.id,
                    trackName: part.name
                });
            });
        });
        return notes;
    }

    // В файле несколько инструментов: спрашиваем, какую партию грузить
    choosePart(parts) {
        return new Promise(resolve => {
            const modal = document.getElementById('part-modal');
            const list = document.getElementById('part-list');
            if (!modal || !list) { resolve(parts[0].id); return; }

            list.innerHTML = '';
            parts.forEach((part, index) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'part-choice';
                button.textContent = (index + 1) + '. ' + part.name + ' — нот ' + part.noteCount +
                    (part.polyphonic ? ' · ' + t('part.polyphonic') : '');
                button.addEventListener('click', () => {
                    modal.hidden = true;
                    resolve(part.id);
                });
                list.appendChild(button);
            });
            modal.hidden = false;
        });
    }

    // Открытие MusicXML: сначала выбор партии, если инструментов несколько
    openMusicXml(text) {
        if (typeof MusicXml === 'undefined') return Promise.resolve(false);
        const parts = MusicXml.listParts ? MusicXml.listParts(text) : [];

        // Ноты стоят одна под другой: спрашиваем, показывать ли верхнюю линию.
        // Отказ возвращает к выбору партии, а если партия одна - не грузим
        const proceed = (id) => {
            const check = MusicXml.parse(text, id);
            if (check.skippedChords) {
                const agreed = window.confirm(t('part.chords', { n: check.skippedChords }));
                if (!agreed) return null;
            }
            return this.applyMusicXml(text, id);
        };

        const ask = () => {
            if (parts.length <= 1) return Promise.resolve(proceed(undefined));
            return this.choosePart(parts).then(id => {
                const result = proceed(id);
                return result === null ? ask() : result;
            });
        };

        return ask();
    }

    // Применяем разобранный MusicXML к модели приложения
    applyMusicXml(text, partId) {
        if (typeof MusicXml === 'undefined') return false;

        const parsed = MusicXml.parse(text, partId);
        if (!parsed.elements.length) {
            this.updateStatus(t('status.musicXmlEmpty'));
            return false;
        }

        this.pushHistory();
        // loading глушит запись истории: иначе каждая нота станет шагом отката
        this.loading = true;
        this.clearAllNotes();

        let skipped = 0;
        // Массовая загрузка: тихий режим глушит перерисовку и автосохранение
        // на каждом элементе. Иначе на 400 нот приходится 400 полных пересчётов
        // стана, время растёт квадратично, и файл открывается секундами
        const silent = { silent: true, history: false };
        parsed.elements.forEach(item => {
            if (item.isRest) {
                this.addRest(null, silent);
            } else {
                const info = this.getNoteInfoByName(item.noteName);
                if (!info) { skipped++; return; }
                this.addNote(info.positionId, item.noteName, null, silent);
            }

            // Элемент всегда добавляется в конец: так дешевле, чем искать по id
            const element = this.notes[this.notes.length - 1];
            if (!element) return;

            // Точку ставим ВСЕГДА, даже нулевую. Иначе нота наследует точку
            // от предыдущего элемента (addNote и addRest её перенимают),
            // и на стане появляются точки там, где их в файле нет
            if (item.duration) this.setElementDuration(element, item.duration, silent);
            this.setElementDotted(element, item.dotted || 0, silent);
            if (item.currentVariant) element.currentVariant = item.currentVariant;

            // Поля лиг и триолей: запись их уже умеет, интерфейс появится позже
            if (item.tuplet) element.tuplet = item.tuplet;
            // Точное время из файла: записываемая длительность не всегда может
            // его выразить, а играть надо по настоящему времени, иначе мелодия
            // расходится с сопровождением
            // Форшлаг: времени не занимает, знак мельче, играется коротко
            if (item.isGrace) {
                element.isGrace = true;
                element.beats = 0;
                // Черта только у перечёркнутого форшлага (slash="yes")
                element.graceSlash = !!item.graceSlash;
                // Знак перерисовываем сразу: он мельче обычного и с чертой
                if (element.element) {
                    element.element.classList.add('is-grace');
                    element.element.setAttribute('data-grace', '1');
                }
                this.refreshElement(element);
            } else if (item.beats) {
                element.beats = item.beats;
            }
            if (item.tiedToNext) element.tiedToNext = true;
            if (item.slurStart) element.slurStart = true;
            if (item.slurEnd) element.slurEnd = true;
            // Тактовая черта и подпись размера из файла: в MusicXML такты
            // заданы явно, поэтому стан повторяет их один в один
            if (item.hasBarLine) element.hasBarLine = true;
            if (item.metre) element.metre = item.metre;
            // Репризы и вольты из MusicXML: без переноса знаки не рисуются
            // и повтор не играется
            if (item.repeatStart) element.repeatStart = true;
            if (item.repeatEnd) element.repeatEnd = true;
            if (item.voltaStart) element.voltaStart = item.voltaStart;
            if (item.voltaStop) element.voltaStop = true;
            // Слой «как играть»: артикуляции, динамика, вилки, слова,
            // ферматы, дыхание, орнаменты и переходы
            if (item.articulations) element.articulations = item.articulations.slice();
            if (item.fermata) element.fermata = true;
            if (item.ornaments) element.ornaments = item.ornaments.slice();
            if (item.breathMark) element.breathMark = true;
            if (item.scoop) element.scoop = true;
            if (item.glissStart) element.glissStart = true;
            if (item.glissStop) element.glissStop = true;
            if (item.stem) element.stem = item.stem;
            if (item.beams) element.beams = item.beams.map(function (beam) {
                return { number: beam.number, value: beam.value };
            });
            if (item.dynamics) element.dynamics = item.dynamics;
            if (item.wedgeStart) element.wedgeStart = item.wedgeStart;
            if (item.wedgeStop) element.wedgeStop = true;
            if (item.words) element.words = item.words.map(function (word) {
                return { text: word.text, placement: word.placement || 'above' };
            });
            if (item.segnoMark) element.segnoMark = item.segnoMark;
            if (item.codaMark) element.codaMark = item.codaMark;
            if (item.segnoSign) element.segnoSign = true;
            if (item.codaSign) element.codaSign = true;
            if (item.dacapo) element.dacapo = true;
            if (item.dalsegno) element.dalsegno = item.dalsegno;
            if (item.tocoda) element.tocoda = item.tocoda;
            if (item.fine) element.fine = true;
            if (typeof item.keyFifths === 'number') element.keyFifths = item.keyFifths;
            if (item.octaveShift) element.octaveShift = item.octaveShift;
            if (item.barStyle) {
                element.barStyle = item.barStyle;
                element.barStyleSide = item.barStyleSide || 'right';
            }
            if (item.noteheadParens) element.noteheadParens = true;

            // Штиль из файла (<stem>) и рёбра: перерисовываем знак,
            // когда все поля уже скопированы
            element.stemUp = this.stemUpFor(element, element.y);
            if (element.element) {
                element.element.setAttribute('data-stem', element.stemUp ? 'up' : 'down');
                this.refreshElement(element);
            }
        });

        // Размер меняется по ходу пьесы: черты пришли из файла, стан рисует
        // их в ручном режиме. Ставим до разметки, чтобы не перерисовывать дважды
        const changesMetre = (parsed.metres || []).length > 1;
        if (changesMetre) {
            this.barLineMode = 'manual';
            const metreRadio = document.querySelector(
                'input[name="barline-mode"][value="manual"]');
            if (metreRadio) metreRadio.checked = true;
        }

        // Одна перерисовка на весь файл и одна запись автосохранения
        this.relayout();
        this.scheduleAutosave();

        this.loading = false;

        // Размеры файла: надпись над станом говорит, что размер меняется
        this.fileMeters = changesMetre ? parsed.metres : [];
        if (this.fileMeters.length > 1) this.updateMeasureInfo();

        // Транспозиция выбранной партии: нужна для сдвига сопровождения
        this.fileTranspose = Number(parsed.transpose) || 0;

        // Сдвиги и режим подписей из расширений: без них файл откроется не так
        const settings = parsed.settings || {};
        if (typeof settings.appSoundShift === 'number') this.appSoundShift = settings.appSoundShift;
        if (typeof settings.saxShift === 'number') this.saxShift = settings.saxShift;
        if (typeof settings.soundingNames === 'boolean') {
            this.soundingNames = settings.soundingNames;
            const toggle = document.getElementById('sounding-names-toggle');
            if (toggle) toggle.checked = this.soundingNames;
        }
        // Новый файл: связь сопровождения с инструментом включаем заново.
        // Иначе после любого ручного 0 следующая пьеса открывалась бы с
        // нулём, хотя инструмент выбран (альт -9 и т.п.)
        this.accompanimentShiftLinked = true;

        // Сдвиг сопровождения: явное значение из файла важнее. Свои файлы
        // несут 0 и снятую связь - в них сопровождение уже в звучащей высоте
        if (settings && typeof settings.accompanimentShift === 'number') {
            this.setAccompanimentShift(settings.accompanimentShift);
            if (settings.accompanimentShiftLinked === false) this.accompanimentShiftLinked = false;
        }

        if (this.afterShiftChange) this.afterShiftChange();

        // Темп: стандартное поле файла, иначе - наше расширение
        const fileTempo = parsed.tempo ||
            (settings && typeof settings.tempo === 'number' ? settings.tempo : 0);
        if (fileTempo) this.setTempo(fileTempo);
        this.applyFileTimeSignature(parsed.timeSignature);

        // Тональность из файла: нужна, чтобы записать её обратно правильно
        if (typeof parsed.fifths === 'number') this.keyFifths = parsed.fifths;

        // Аккомпанемент держим в памяти отдельно: на стане его нет,
        // но его можно включить во время проигрывания
        this.accompaniment = this.buildAccompaniment(text, partId);
        this.renderAccompanimentPanel();

        // Предупреждения о том, что ноты могли уехать или потеряться
        const warnings = [];
        if (parsed.clefSign && parsed.clefSign !== 'G') {
            warnings.push(t('status.musicXmlClef'));
        }
        if (parsed.skippedGrace) {
            warnings.push(t('status.musicXmlGrace', { n: parsed.skippedGrace }));
        }
        if (parsed.skippedVoices) {
            warnings.push(t('status.musicXmlVoices', { n: parsed.skippedVoices }));
        }
        // В файле несколько инструментов: говорим, какая партия взята
        if (parsed.partCount > 1) {
            warnings.push(t('status.musicXmlParts', { n: parsed.partCount, name: parsed.chosenPart || '1' }));
        }

        this.deselectNote();
        this.relayout();
        let message = skipped
            ? t('status.musicXmlLoadedPartial', { n: this.notes.length, skipped: skipped })
            : t('status.musicXmlLoaded', { n: this.notes.length });
        if (warnings.length) message += ' · ' + warnings.join(' · ');
        this.updateStatus(message);
        this.scheduleAutosave();
        return true;
    }
}

// Инициализация приложения
document.addEventListener('DOMContentLoaded', () => {
    const staffManager = new FullRangeStaffManager('systems');
    window.staffManager = staffManager;
    
    // Кнопки быстрых нот были удалены из HTML
    
    // Управление нотами
    document.getElementById('btn-note-up').addEventListener('click', () => {
        staffManager.changeSelectionPitch(1);
    });
    
    document.getElementById('btn-note-down').addEventListener('click', () => {
        staffManager.changeSelectionPitch(-1);
    });
    
    document.getElementById('btn-insert-note').addEventListener('click', () => {
        staffManager.insertNoteBefore();
        releaseButtonFocus();
    });
    
    document.getElementById('btn-delete-note').addEventListener('click', () => {
        staffManager.deleteSelectedNote();
    });
    
    document.getElementById('btn-undo').addEventListener('click', () => {
        staffManager.undo();
    });
    
    document.getElementById('btn-redo').addEventListener('click', () => {
        staffManager.redo();
    });
    
    document.getElementById('btn-midi-save').addEventListener('click', () => {
        staffManager.saveMidiFile();
        releaseButtonFocus();
    });
    
    document.getElementById('btn-duration-longer').addEventListener('click', () => {
        staffManager.changeSelectionDuration(1);
        releaseButtonFocus();
    });

    document.getElementById('btn-duration-shorter').addEventListener('click', () => {
        staffManager.changeSelectionDuration(-1);
        releaseButtonFocus();
    });

    document.getElementById('btn-tie').addEventListener('click', () => {
        staffManager.toggleTie();
        releaseButtonFocus();
    });

    document.getElementById('btn-slur').addEventListener('click', () => {
        staffManager.toggleSlur();
        releaseButtonFocus();
    });

    document.getElementById('btn-tuplet3').addEventListener('click', () => {
        staffManager.setTuplet(3);
        releaseButtonFocus();
    });

    document.getElementById('btn-tuplet5').addEventListener('click', () => {
        staffManager.setTuplet(5);
        releaseButtonFocus();
    });

    document.getElementById('btn-clear').addEventListener('click', () => {
        if (confirm(t('status.confirmClear'))) {
            staffManager.pushHistory();
            staffManager.clearAllNotes();
            staffManager.setCurrentFile('');
        }
    });
    
    document.getElementById('btn-transpose-up').addEventListener('click', () => {
        staffManager.transposeAllNotes(1);
    });
    
    document.getElementById('btn-transpose-down').addEventListener('click', () => {
        staffManager.transposeAllNotes(-1);
    });
    
    // Сдвиг инструмента: поле, кнопки «минус» и «плюс», кнопки типовых саксофонов
    // Тонкая настройка: два сдвига с кнопками и связь аппликатуры со станом
    document.getElementById('app-sound-shift').addEventListener('change', (e) => {
        staffManager.setAppSoundShift(e.target.value);
    });

    document.getElementById('btn-app-shift-minus').addEventListener('click', () => {
        staffManager.setAppSoundShift(staffManager.appSoundShift - 1);
    });

    document.getElementById('btn-app-shift-plus').addEventListener('click', () => {
        staffManager.setAppSoundShift(staffManager.appSoundShift + 1);
    });

    document.getElementById('sax-sound-shift').addEventListener('change', (e) => {
        staffManager.setSaxSoundShift(e.target.value);
    });

    document.getElementById('btn-sax-shift-minus').addEventListener('click', () => {
        staffManager.setSaxSoundShift(staffManager.saxShift - 1);
    });

    document.getElementById('btn-sax-shift-plus').addEventListener('click', () => {
        staffManager.setSaxSoundShift(staffManager.saxShift + 1);
    });

    document.getElementById('fingering-linked').addEventListener('change', (e) => {
        staffManager.setSoundingNames(e.target.checked);
    });

    document.querySelectorAll('.btn-preset').forEach(button => {
        button.addEventListener('click', () => staffManager.applyPreset(button));
    });

    document.getElementById('fine-toggle').addEventListener('click', () => {
        staffManager.toggleFineBlock();
    });

    document.getElementById('fine-toggle').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            staffManager.toggleFineBlock();
        }
    });

    // Темп меняется кнопками с шагом 5, поле остаётся редактируемым вручную
    document.getElementById('btn-tempo-minus').addEventListener('click', () => {
        staffManager.setTempo(staffManager.tempo - 5);
    });

    document.getElementById('btn-tempo-plus').addEventListener('click', () => {
        staffManager.setTempo(staffManager.tempo + 5);
    });
    // Сдвиги применяем при запуске: плееру, полям, пресетам и примеру
    staffManager.melodyPlayer.setTranspose(staffManager.soundSemitones());
    staffManager.syncFineControls();
    staffManager.syncPresetHighlight();
    staffManager.updateInstrumentExample();
    staffManager.restoreFineBlock();
    // Сохранение/загрузка
    document.getElementById('btn-save').addEventListener('click', () => {
        staffManager.saveMusicXmlFile();
        releaseButtonFocus();
    });
    
    document.getElementById('btn-load').addEventListener('click', () => {
        document.getElementById('file-input').click();
    });
    
    // После работы с файлами кнопка остаётся в фокусе. Тогда следующее
    // нажатие пробела нажимает её снова: вместо проигрывания открывается
    // выбор файла. Снимаем фокус - дальше пробел снова управляет музыкой.
    function releaseButtonFocus() {
        const active = document.activeElement;
        if (active && active.tagName === 'BUTTON') active.blur();
    }
    
    document.getElementById('file-input').addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) {
            staffManager.loadFromFile(file);
        }
        e.target.value = ''; // Сбрасываем значение
        releaseButtonFocus();
    });
    
    // Настройки
    document.getElementById('image-size-slider').addEventListener('input', (e) => {
        const size = parseInt(e.target.value);
        staffManager.updateImageSize(size);
        staffManager.scheduleAutosave();
    });
    
    document.getElementById('show-note-names').addEventListener('change', (e) => {
        staffManager.updateNoteNamesVisibility(e.target.checked);
        staffManager.scheduleAutosave();
    });

    const duplicateToggle = document.getElementById('duplicate-accidentals-toggle');
    if (duplicateToggle) {
        duplicateToggle.addEventListener('change', (e) => {
            staffManager.setDuplicateAccidentals(e.target.checked);
        });
    }

    // Черта у форшлагов: как в файле, всегда или никогда
    const graceSlashField = document.getElementById('grace-slash-mode');
    if (graceSlashField) {
        graceSlashField.value = staffManager.graceSlashMode;
        graceSlashField.addEventListener('change', (e) => {
            staffManager.applyGraceSlashMode(e.target.value);
        });
    }
    
    // Режим отображения альтераций: переписываем уже добавленные ноты
    document.querySelectorAll('input[name="accidentals-mode"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            staffManager.setDisplayMode(e.target.value);
        });
    });
    
    // Паузы
    // Диезы и бемоли: выделенные ноты, а без выделения - вся мелодия
    document.getElementById('btn-accidentals-sharps').addEventListener('click', () => {
        staffManager.convertAccidentalsMode('sharps');
    });
    document.getElementById('btn-accidentals-flats').addEventListener('click', () => {
        staffManager.convertAccidentalsMode('flats');
    });

    document.getElementById('btn-add-rest').addEventListener('click', () => {
        // Если нота выделена, пауза встаёт после неё: набираем слева
        // направо. Без выделения - в конец мелодии
        staffManager.insertRestAfter();
        });
    
    // Темп и воспроизведение
    document.getElementById('tempo-input').addEventListener('change', (e) => {
        staffManager.setTempo(e.target.value);
        staffManager.scheduleAutosave();
    });
    
    document.getElementById('btn-play').addEventListener('click', playMelody);
    document.getElementById('btn-stop').addEventListener('click', stopMelody);

    // Свёрнутая панель: свернуть, развернуть, играть, стоп
    document.getElementById('btn-sidebar-toggle').addEventListener('click', () => {
        staffManager.applySidebarCollapsed(true);
    });
    document.getElementById('btn-rail-expand').addEventListener('click', () => {
        staffManager.applySidebarCollapsed(false);
    });
    document.getElementById('btn-rail-play').addEventListener('click', playMelody);
    document.getElementById('btn-rail-stop').addEventListener('click', stopMelody);

    // Развернуть или свернуть все разделы панели
    document.getElementById('btn-sections-expand').addEventListener('click', () => {
        staffManager.setAllSectionsCollapsed(false);
    });
    document.getElementById('btn-sections-collapse').addEventListener('click', () => {
        staffManager.setAllSectionsCollapsed(true);
    });

    // Сброс счётчика повторов из свёрнутой полоски
    document.getElementById('btn-rail-loop-reset').addEventListener('click', () => {
        staffManager.resetLoopCounter();
    });

    // Аудио-аккомпанемент: выбираем музыкальный файл и играем его с мелодией
    const audioButton = document.getElementById('btn-audio-accompaniment');
    const audioInput = document.getElementById('audio-input');
    if (audioButton && audioInput) {
        audioButton.addEventListener('click', () => audioInput.click());
        audioInput.addEventListener('change', (e) => {
            const file = e.target.files && e.target.files[0];
            staffManager.loadAudioTrackFile(file);
            e.target.value = '';
        });
    }

    // Сдвиги начала и конца и скорость: меняем на лету
    ['audio-start', 'audio-end', 'audio-rate'].forEach((id) => {
        const field = document.getElementById(id);
        if (!field) return;
        field.addEventListener('change', () => staffManager.readAudioSettingsFromFields());
    });

    const audioClearButton = document.getElementById('btn-audio-clear');
    if (audioClearButton) {
        audioClearButton.addEventListener('click', () => staffManager.clearAudioTrack());
    }


    // Печать: кнопка в панели, окно с заголовком и кнопки окна
    const printButton = document.getElementById('btn-print');
    if (printButton) {
        printButton.addEventListener('click', () => staffManager.openPrintDialog());
    }

    const printGoButton = document.getElementById('btn-print-go');
    if (printGoButton) {
        printGoButton.addEventListener('click', () => staffManager.printNow());
    }

    // Масштаб печати: поле принимает любой процент, кнопки двигают по пять
    const scaleMinusButton = document.getElementById('btn-print-scale-minus');
    const scalePlusButton = document.getElementById('btn-print-scale-plus');
    const scaleFieldInput = document.getElementById('print-scale');

    function stepPrintScale(delta) {
        if (!scaleFieldInput) return;
        const current = staffManager.clampPrintScale(Number(scaleFieldInput.value) || 100);
        scaleFieldInput.value = String(staffManager.clampPrintScale(current + delta));
    }

    if (scaleMinusButton) {
        scaleMinusButton.addEventListener('click', () => stepPrintScale(-5));
    }
    if (scalePlusButton) {
        scalePlusButton.addEventListener('click', () => stepPrintScale(5));
    }

    // Введённое руками сразу приводим к допустимым границам
    if (scaleFieldInput) {
        scaleFieldInput.addEventListener('change', () => {
            scaleFieldInput.value = String(staffManager.clampPrintScale(scaleFieldInput.value));
        });
    }

    const printCancelButton = document.getElementById('btn-print-cancel');
    if (printCancelButton) {
        printCancelButton.addEventListener('click', () => staffManager.closePrintDialog());
    }

    // Браузер сообщает, когда начинается и заканчивается печать:
    // перекладываем стан под ширину листа и возвращаем обратно
    window.addEventListener('beforeprint', () => staffManager.beforePrint());
    window.addEventListener('afterprint', () => staffManager.afterPrint());

    const printModal = document.getElementById('print-modal');
    if (printModal) {
        printModal.addEventListener('click', (e) => {
            if (e.target === printModal) staffManager.closePrintDialog();
        });
    }

    // Фрагмент для разучивания: отмечаем выделенную ноту началом или концом
    const fragmentStartButton = document.getElementById('btn-fragment-start');
    if (fragmentStartButton) {
        fragmentStartButton.addEventListener('click', () => staffManager.setFragmentStart());
    }

    const fragmentEndButton = document.getElementById('btn-fragment-end');
    if (fragmentEndButton) {
        fragmentEndButton.addEventListener('click', () => staffManager.setFragmentEnd());
    }

    const fragmentClearButton = document.getElementById('btn-fragment-clear');
    if (fragmentClearButton) {
        fragmentClearButton.addEventListener('click', () => staffManager.clearFragment());
    }

    staffManager.updateFragmentButtons();

    // Клик по ноте во время игры переносит проигрывание на это место.
    // Выделение при этом не ставится: пользователь слушает, а не правит
    staffManager.playFromElement = function (element) {
        playMelody(element);
    };

    // Стрелка влево или вправо во время игры перескакивает на соседнюю ноту
    // и продолжает звук с неё. Возвращает true, если переход сделан
    staffManager.seekBy = function (step) {
        const player = staffManager.melodyPlayer;
        if (!player || !player.playing || !player.timeline) return false;

        const fullSequence = Playback.buildSequence(staffManager.notes);
        if (!fullSequence.length) return false;

        // Номер звучащей ноты: где начали плюс сколько уже прошли
        const current = (Number(staffManager.playStartIndex) || 0) + (player.timelineIndex || 0);
        const target = current + step;
        if (target < 0 || target >= fullSequence.length) return false;

        playMelody(null, target);
        return true;
    };
    
    function setPlayingState(playing) {
        // «Играть» не блокируем: повторное нажатие начинает мелодию сначала
        document.getElementById('btn-play').disabled = false;
        document.getElementById('btn-stop').disabled = !playing;
        // Те же кнопки в свёрнутой панели
        staffManager.syncRailButtons();
    }
    
    // fromElement - играть с этой ноты (клик по ноте во время игры).
    // fromIndex - играть с этого места в порядке воспроизведения (стрелки).
    // Без них начинаем с выделенной ноты или с начала
    function playMelody(fromElement, fromIndex) {
        if (staffManager.notes.length === 0) {
            staffManager.updateStatus(t('status.addNotesFirst'));
            return;
        }

        // Уже играем или идёт отсчёт - нажатие «Играть» начинает сначала:
        // останавливаем текущее проигрывание и запускаем заново. Иначе
        // второй вызов заводил второй отсчёт и мелодия зацикливалась
        if ((staffManager.melodyPlayer && staffManager.melodyPlayer.playing) ||
            staffManager.countInRunning) {
            stopMelody();
        }

        // Порядок воспроизведения учитывает репризу: участок играется дважды
        const fullSequence = Playback.buildSequence(staffManager.notes);
        const repeats = Playback.computeRepeatPairs(staffManager.notes).length;
        const repeatText = repeats ? t('status.playingRepeat', { n: repeats }) : '';
        
        // Отмеченный фрагмент важнее выделенной ноты: играем только его
        const fragment = staffManager.fragmentBounds(fullSequence);
        const startIndex = fragment
            ? fragment.start
            : (typeof fromIndex === 'number'
                ? Math.max(0, Math.min(fullSequence.length - 1, fromIndex))
                : (fromElement
                    ? Math.max(0, fullSequence.indexOf(fromElement))
                    : selectedStartIndex(fullSequence)));
        // Запоминаем, откуда пошло проигрывание: по этому числу стрелки
        // считают, какая нота звучит сейчас, и перескакивают на соседнюю
        staffManager.playStartIndex = startIndex;
        // Фрагмент режется по последней отмеченной ноте, обычный запуск - до конца
        const sequence = fragment
            ? fullSequence.slice(fragment.start, fragment.end + 1)
            : (startIndex > 0 ? fullSequence.slice(startIndex) : fullSequence);
        const fromText = startIndex > 0 ? t('status.playingFrom') : '';
        
        function start(isRepeat) {
            // Своё озвучивание отдельных нот гасим: иначе оно наложится
            staffManager.stopNotePreview();

            // Экран переводим на строку начала до включения звука: смещение
            // мгновенное, а на отрисовку кадра есть запас leadIn в плеере
            staffManager.followPlayback(sequence[0], { instant: true });
            
            // Узлы подсветки готовим заранее: в кадре не должно быть поиска по документу
            staffManager.prepareHighlightNodes(sequence);
            staffManager.melodyPlayer.setTranspose(staffManager.soundSemitones());
            staffManager.melodyPlayer.setAccompanimentTranspose(
                staffManager.accompanimentShift + staffManager.allTransposeShift);

            // Настройки проигрывания отдельно от обработчиков. Плеер читает
            // сопровождение и галочки звука ТОЛЬКО отсюда. Раньше они лежали
            // в обработчиках, поэтому аккомпанемент не звучал, а галочки
            // «звук основной» и «звук сопровождения» ни на что не влияли
            // С какой доли начинаем: сопровождение стартует с того же места
            let accompanimentFromBeat = 0;
            if (startIndex > 0) {
                for (let i = 0; i < startIndex; i++) {
                    const element = fullSequence[i];
                    accompanimentFromBeat += Playback.beatsOf(element);
                }
            }

            const playOptions = isRepeat
                ? {
                    // После отсчёта длиной в такт ждать ещё две секунды не нужно:
                    // небольшой запас остаётся только на постановку нот
                    leadIn: staffManager.countIn ? 0.05 : LOOP_PAUSE_SECONDS,
                    tailMs: 0,
                    metronome: staffManager.metronome,
                    beatsPerBar: staffManager.measureBeats()
                }
                : { metronome: staffManager.metronome, beatsPerBar: staffManager.measureBeats() };
            // Аудио-файл заменяет партии: два сопровождения сразу не нужны
            const hasAudio = !!staffManager.audioTrackBuffer;
            playOptions.accompaniment = hasAudio ? [] : (staffManager.accompaniment || []);
            playOptions.audioTrack = staffManager.audioTrackBuffer;
            playOptions.audioTrackName = staffManager.audioTrackName;
            playOptions.audioTrackUrl = staffManager.audioTrackUrl;
            playOptions.audioTrackDuration = staffManager.audioTrackBuffer
                ? staffManager.audioTrackBuffer.duration : 0;
            playOptions.audioSettings = staffManager.audioSettings();
            playOptions.accompanimentFromBeat = accompanimentFromBeat;
            playOptions.accompanimentTracks = staffManager.accompanimentSettings;
            playOptions.accompanimentVolume = staffManager.accompanimentVolume;
            playOptions.mainVolume = staffManager.mainVolume;
            playOptions.muteMain = !!staffManager.mainMuted;
            playOptions.muteAccompaniment = !!staffManager.accompanimentMuted;

            const started = staffManager.melodyPlayer.play(sequence, staffManager.tempo, {
                onElement: (index, element) => {
                    staffManager.highlightElement(element);
                    staffManager.followPlayback(element);
                },
                onEnd: () => {
                    // Круг закончился. Сколько раз играть - читаем сейчас:
                    // галочку и число повторов можно менять прямо во время игры
                    staffManager.loopCount = (staffManager.loopCount || 0) + 1;
                    const repeats = staffManager.loopRepeats || 20;
                    const keepLooping = staffManager.loopPlayback &&
                        staffManager.loopCount < repeats;

                    if (keepLooping) {
                        staffManager.highlightElement(null);
                        // К началу возвращаемся сразу: иначе экран остался
                        // бы в конце пьесы до первого подъёма
                        staffManager.followPlayback(sequence[0], { instant: true });
                        staffManager.updateLoopCounter();

                        // Отсчёт перед каждым повтором, а не только в начале.
                        // Пауза тогда не нужна: отсчёт сам даёт три секунды
                        if (staffManager.countIn) {
                            staffManager.runCountIn(() => start(true), sequence[0]);
                            return;
                        }

                        staffManager.updateStatus(t('status.loopPause'));
                        start(true);
                        return;
                    }

                    staffManager.highlightElement(null);
                    setPlayingState(false);
                    staffManager.loopCounterVisible = false;
                    staffManager.updateLoopCounter();
                    // Если круги кончились по счёту - так и скажем
                    if (staffManager.loopPlayback && staffManager.loopCount >= repeats) {
                        staffManager.updateStatus(t('status.loopDone', { n: staffManager.loopCount }));
                    } else {
                        staffManager.updateStatus(t('status.playDone'));
                    }
                },
                onUnsupported: () => {
                    setPlayingState(false);
                    staffManager.loopCounterVisible = false;
                    staffManager.updateLoopCounter(true);
                    staffManager.updateStatus(t('status.noAudio'));
                }
            }, playOptions);
            
            if (!started) {
                // Звук не поднялся: кнопки возвращаем, иначе «Играть» останется
                // недоступной, а «Стоп» - активной
                setPlayingState(false);
                return;
            }
            
            setPlayingState(true);
            // Счётчик кругов виден всё проигрывание по кругу, включая паузы
            // и отсчёт между кругами: в это время как раз видно, какой повтор
            // будет следующим и сколько осталось
            staffManager.loopCounterVisible = true;
            staffManager.updateLoopCounter();
            
            if (staffManager.loopPlayback) {
                staffManager.updateStatus(t('status.playingLoop', {
                    tempo: staffManager.tempo,
                    count: sequence.length,
                    repeat: repeatText,
                    from: fromText
                }));
            } else {
                const seconds = Playback.totalSeconds(sequence, staffManager.tempo);
                staffManager.updateStatus(t('status.playing', {
                    tempo: staffManager.tempo,
                    count: sequence.length,
                    repeat: repeatText,
                    from: fromText,
                    seconds: seconds.toFixed(1)
                }));
            }
        }
        
        // Счёт кругов не сбрасываем: пауза (кнопка или пробел) и повторный
        // запуск продолжают счёт. С нуля - только если круги уже кончились
        // или мелодию сменили: иначе новый запуск сразу считался бы готовым
        if ((staffManager.loopCount || 0) >= (staffManager.loopRepeats || 20)) {
            staffManager.loopCount = 0;
        }
        staffManager.updateLoopCounter();

        // Включён отсчёт - сначала такт с цифрами, потом игра. Кнопки сразу
        // переводим в «играем»: иначе второе нажатие запускало второй отсчёт,
        // и два таймера начинали игру дважды
        if (staffManager.countIn) {
            setPlayingState(true);
            staffManager.loopCounterVisible = true;
            staffManager.updateLoopCounter();
            staffManager.runCountIn(() => start(), sequence[0]);
        } else {
            start();
        }
    }
    
    // Место выделенной ноты в порядке воспроизведения.
    // 0 - если ничего не выделено или выделен первый элемент.
    function selectedStartIndex(sequence) {
        const id = staffManager.selectedNoteId;
        if (!id) return 0;
        
        const selected = staffManager.notes.find(note => note.id === id);
        if (!selected) return 0;
        
        const index = sequence.indexOf(selected);
        return index > 0 ? index : 0;
    }
    
    // Пробел запускает и останавливает проигрывание
    function isTypingTarget(node) {
        if (!node || !node.tagName) return false;
        const tag = node.tagName.toLowerCase();
        if (tag === 'textarea' || tag === 'select') return true;
        if (node.isContentEditable === true) return true;
        
        // Из полей ввода текстом считаются только текстовые: у ползунка
        // размера и у флажков своих сочетаний нет, и Ctrl+Z в них должен
        // работать как откат действия, а не пропадать
        if (tag !== 'input') return false;
        
        const type = (node.type || 'text').toLowerCase();
        return ['text', 'number', 'search', 'email', 'password', 'tel', 'url'].indexOf(type) >= 0;
    }
    
    function toggleMelody() {
        // Отсчёт - это уже начатый запуск: второе нажатие должно останавливать
        // игру, а не заводить второй отсчёт
        if ((staffManager.melodyPlayer && staffManager.melodyPlayer.playing) ||
            staffManager.countInRunning) {
            stopMelody();
        } else {
            playMelody();
        }
    }
    
    document.addEventListener('keydown', (event) => {
        // В полях ввода клавиши остаются своими: в поле темпа стрелки
        // меняют число, в ползунке размера - размер картинки
        if (isTypingTarget(event.target)) return;
        
        // Ctrl+Z - откат, Ctrl+Y или Ctrl+Shift+Z - возврат.
        // Клавишу определяем по физической позиции (code), а не по символу:
        // на русской раскладке та же клавиша даёт "я", и сочетание не срабатывало
        if ((event.ctrlKey || event.metaKey) && !event.altKey) {
            const key = (event.key || '').toLowerCase();
            const isZ = event.code === 'KeyZ' || key === 'z' || key === 'я';
            const isY = event.code === 'KeyY' || key === 'y' || key === 'н';
            
            if (isZ) {
                event.preventDefault();
                if (event.shiftKey) {
                    staffManager.redo();
                } else {
                    staffManager.undo();
                }
                return;
            }
            
            if (isY) {
                event.preventDefault();
                staffManager.redo();
                return;
            }

            // Если выделен текст, сочетание принадлежит браузеру: иначе
            // нельзя скопировать имя файла или сообщение в подвале
            const selection = window.getSelection && window.getSelection();
            if (selection && String(selection.toString() || '').trim()) return;

            // Копировать, вырезать, вставить. Клавишу берём по позиции:
            // на русской раскладке те же клавиши дают с, ч, м
            const isC = event.code === 'KeyC' || key === 'c' || key === 'с';
            const isX = event.code === 'KeyX' || key === 'x' || key === 'ч';
            const isV = event.code === 'KeyV' || key === 'v' || key === 'м';

            if (isC) { event.preventDefault(); staffManager.copySelection(); return; }
            if (isX) { event.preventDefault(); staffManager.cutSelection(); return; }
            if (isV) { event.preventDefault(); staffManager.pasteClipboard(); return; }
        }
        
        // Ctrl+A - выделить всю мелодию
        if ((event.ctrlKey || event.metaKey) && !event.altKey &&
            (event.code === 'KeyA' || (event.key || '').toLowerCase() === 'a' || event.key === 'ф')) {
            event.preventDefault();
            staffManager.selectAllNotes();
            return;
        }

        // Escape - снять выделение
        if (event.key === 'Escape' && staffManager.selectedNoteId) {
            staffManager.deselectNote();
            return;
        }

        // Shift+влево или вправо - расширить выделение на соседнюю ноту
        if (event.shiftKey && !event.ctrlKey && !event.altKey &&
            (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
            if (staffManager.extendSelectionBy(event.key === 'ArrowRight' ? 1 : -1)) {
                event.preventDefault();
                return;
            }
        }

        const isSpace = event.key === ' ' || event.code === 'Space';
        
        if (isSpace) {
            if (event.repeat) return;
            
            // На кнопке или ссылке пробел нажимает её - не отбираем
            if (event.target && event.target.closest && event.target.closest('button, a')) return;
            
            // При открытом окне «О проекте» пробел не должен включать музыку
            if (document.querySelector('#about-modal:not([hidden]), #help-modal:not([hidden])')) return;
            
            event.preventDefault();
            toggleMelody();
            return;
        }
        
        const isLeft = event.key === 'ArrowLeft';
        const isRight = event.key === 'ArrowRight';
        const isUp = event.key === 'ArrowUp';
        const isDown = event.key === 'ArrowDown';
        
        // Стрелки, а также Delete и Insert обрабатываются ниже
        const isDelete = event.key === 'Delete';
        const isInsert = event.key === 'Insert';
        if (!isLeft && !isRight && !isUp && !isDown && !isDelete && !isInsert) return;
        
        // При открытом окне стрелки не должны двигать ноты за ним
        if (document.querySelector('#about-modal:not([hidden]), #help-modal:not([hidden])')) return;
        
        // Влево и вправо - переход по ногам. Во время игры эти же клавиши
        // перескакивают по звучащим нотам: зазвучало с соседней, без паузы
        if (isLeft || isRight) {
            event.preventDefault();
            if (staffManager.seekBy && staffManager.seekBy(isRight ? 1 : -1)) return;
            staffManager.moveSelection(isRight ? 1 : -1);
            return;
        }
        
        // Alt со стрелкой - длительность выделенного
        if (event.altKey && (isUp || isDown)) {
            event.preventDefault();
            staffManager.changeSelectedDuration(isUp ? 1 : -1);
            return;
        }
        
        // Shift со стрелкой вверх или вниз - смена высоты ноты
        if (event.shiftKey && (isUp || isDown)) {
            event.preventDefault();
            staffManager.changeSelectionPitch(isUp ? 1 : -1);
            return;
        }
        
        // Delete - удалить выделенную ноту или паузу
        if (event.key === 'Delete') {
            event.preventDefault();
            staffManager.deleteSelectedNote();
            return;
        }
        
        // Insert - вставить ноту, Shift+Insert - паузу
        if (event.key === 'Insert') {
            event.preventDefault();
            if (event.shiftKey) {
                staffManager.insertRestAfter();
            } else {
                staffManager.insertNoteBefore();
            }
        }
    });
    
    function stopMelody() {
        staffManager.clearCountIn();
        staffManager.melodyPlayer.stop();
        staffManager.highlightElement(null);
        setPlayingState(false);
        // Счётчик повторов не гасим и не обнуляем: плашка остаётся при
        // включённом круге, сброс - кнопкой на самой плашке
        staffManager.loopCounterVisible = false;
        staffManager.updateLoopCounter();
        staffManager.updateStatus(t('status.playStopped'));
    }
    
    // Автосохранение при закрытии - подстраховка к автосохранению после каждого изменения
    window.addEventListener('beforeunload', () => {
        staffManager.saveToLocalStorage(true);
    });
    
    // Размер такта и режим тактовых черт
    document.getElementById('time-signature').addEventListener('change', (e) => {
        staffManager.setTimeSignature(e.target.value);
    });
    
    document.querySelectorAll('input[name="barline-mode"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            staffManager.setBarLineMode(e.target.value);
        });
    });
    
    // Управление тактовыми чертами
    document.getElementById('btn-add-barline').addEventListener('click', () => {
        staffManager.addBarLine();
    });
    
    document.getElementById('btn-remove-barline').addEventListener('click', () => {
        staffManager.removeBarLine();
    });
    
    // Реприза
    document.getElementById('btn-repeat-start').addEventListener('click', () => {
        staffManager.toggleRepeatStart();
    });
    
    document.getElementById('btn-repeat-end').addEventListener('click', () => {
        staffManager.toggleRepeatEnd();
    });
    
    // Автозагрузка при старте
    setTimeout(() => {
        staffManager.loadFromLocalStorage();
    }, 100);
    
    console.log('Saxophone Fingering Assistant - Full Range Version загружен');
});