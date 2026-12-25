// Saxophone Fingering Assistant - воспроизведение мелодии
// Звук синтезируется через Web Audio API: без внешних библиотек и без файлов сэмплов.
// Расчёт длительностей и частот вынесен в чистые функции, пригодные для проверки в Node.

(function (root, factory) {
    var api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    } else {
        root.Playback = api;
    }
}(typeof window !== 'undefined' ? window : this, function () {
    'use strict';

    var NOTE_RE = /^([A-Ga-g])(#{1,3}|b{1,3})?(-?\d+)$/;
    var SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

    // Знак альтерации: ## = +2, bb = -2 (двойные знаки - тоже полутоны)
    function accidentalValue(sign) {
        if (!sign) return 0;
        return sign.charAt(0) === '#' ? sign.length : -sign.length;
    }

    // 'C#4' / 'Db4' -> частота в герцах. A4 = 440 Гц.
    // semitones - сдвиг инструмента: 0 даёт записанную ноту, -12 звучит на октаву ниже
    // Сдвиг имени ноты на полутоны: C4 при -12 даёт C3.
    // Нужен для аппликатуры: сдвиг инструмента меняет набор клавиш
    function transposeNoteName(name, semitones) {
        var m = NOTE_RE.exec(String(name == null ? '' : name).trim());
        if (!m) return name;

        var base = SEMITONE[m[1].toUpperCase()];
        var accidental = accidentalValue(m[2]);
        var midi = (parseInt(m[3], 10) + 1) * 12 + base + accidental + (Number(semitones) || 0);
        var names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

        return names[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
    }
    function noteToFrequency(name, semitones) {
        var m = NOTE_RE.exec(String(name == null ? '' : name).trim());
        if (!m) return null;
        var base = SEMITONE[m[1].toUpperCase()];
        var accidental = accidentalValue(m[2]);
        var midi = (parseInt(m[3], 10) + 1) * 12 + base + accidental + (Number(semitones) || 0);
        return 440 * Math.pow(2, (midi - 69) / 12);
    }

    // Длительность элемента в долях (четвертях). duration - знаменатель, dotted - точка.
    // Число точек у ноты. Булево значение из старых файлов считается одной точкой
    function dotCount(value) {
        if (value === true) return 1;
        var count = Number(value);
        if (!count || count < 0) return 0;
        return Math.min(3, Math.floor(count));
    }

    // tuplet - отношение группы: { actual: 3, normal: 2 } значит три ноты
    // в времени двух. Без него длительность считается как обычно
    function beatsFor(duration, dotted, tuplet) {
        var denominator = duration || 4;
        var beats = 4 / denominator;

        // Каждая следующая точка добавляет половину предыдущей добавки:
        // одна - 1.5 длительности, две - 1.75, три - 1.875
        var factor = 1;
        var part = 0.5;
        var dots = dotCount(dotted);
        for (var i = 0; i < dots; i++) {
            factor += part;
            part = part / 2;
        }

        beats = beats * factor;

        if (tuplet && tuplet.actual && tuplet.normal) {
            beats = beats * (Number(tuplet.normal) / Number(tuplet.actual));
        }

        return beats;
    }

    // Длительность элемента в долях с учётом точного времени из файла.
    // В MusicXML <type> бывает приблизительным (так пишут конвертеры из MIDI),
    // а настоящее время лежит в <duration>; разбор кладёт его в поле beats.
    // Если верить одному <type>, мелодия уезжает относительно сопровождения
    function beatsOf(element) {
        // Форшлаг звучит до своей ноты и в такте места не занимает
        if (element && element.isGrace) return 0;
        if (element && typeof element.beats === 'number' && element.beats > 0) return element.beats;
        return beatsFor(element && element.duration, element && element.dotted, element && element.tuplet);
    }

    // Длительность элемента в секундах при заданном темпе.
    function secondsFor(element, tempo) {
        var bpm = tempo > 0 ? tempo : 80;
        return beatsOf(element) * (60 / bpm);
    }

    function totalSeconds(elements, tempo) {
        var sum = 0;
        for (var i = 0; i < (elements || []).length; i++) {
            sum += secondsFor(elements[i], tempo);
        }
        return sum;
    }

    // --- реприза ---

    // Пары «начало - конец» репризы.
    // Участки идут последовательно и не вкладываются друг в друга: вложенное
    // начало игнорируется. Закрывающий знак без открывающего означает повтор
    // с начала мелодии - так это читается и в нотной записи.
    function computeRepeatPairs(elements) {
        var list = elements || [];
        var pairs = [];
        var openStart = -1;

        for (var i = 0; i < list.length; i++) {
            var element = list[i];

            // Начало и конец на одном элементе - участок из одного элемента
            if (element.repeatStart && element.repeatEnd && openStart === -1) {
                pairs.push({ start: i, end: i, fromStart: false });
                continue;
            }

            if (element.repeatEnd) {
                var fromStart = openStart === -1;
                pairs.push({
                    start: fromStart ? 0 : openStart,
                    end: i,
                    fromStart: fromStart
                });
                openStart = -1;
                continue;
            }

            if (element.repeatStart && openStart === -1) {
                openStart = i;
            }
        }

        return pairs;
    }

    // Концовки (вольты): участки от voltaStart до voltaStop, номер - строка.
    // Соседние концовки собираем в группы: группа - это одна реприза
    // с несколькими проходами (1-я концовка, 2-я и т.д.)
    function computeVoltaRanges(elements) {
        var list = elements || [];
        var ranges = [];
        var open = null;

        for (var i = 0; i < list.length; i++) {
            var element = list[i];
            if (element.voltaStart) {
                if (open) { open.end = i - 1; ranges.push(open); }
                open = { start: i, end: i, number: String(element.voltaStart) };
            }
            if (open && element.voltaStop) {
                open.end = i;
                ranges.push(open);
                open = null;
            }
        }
        if (open) { open.end = list.length - 1; ranges.push(open); }
        return ranges;
    }

    function groupVoltas(ranges) {
        var groups = [];
        var current = null;
        ranges.forEach(function (range) {
            if (current && range.start <= current.end + 1) {
                current.ranges.push(range);
                current.end = range.end;
            } else {
                current = { ranges: [range], start: range.start, end: range.end };
                groups.push(current);
            }
        });
        return groups;
    }

    function voltaRangeAt(group, index) {
        for (var i = 0; i < group.ranges.length; i++) {
            if (index >= group.ranges[i].start && index <= group.ranges[i].end) return group.ranges[i];
        }
        return null;
    }

    function voltaGroupAt(groups, index) {
        for (var i = 0; i < groups.length; i++) {
            if (index >= groups[i].start && index <= groups[i].end) return groups[i];
        }
        return null;
    }

    // --- слой «как играть» ---

    // Относительная громкость динамики: f - середина, ppp тихо, fff громко
    var DYNAMIC_LEVELS = {
        ppp: 0.35, pp: 0.5, p: 0.65, mp: 0.8, mf: 0.9,
        f: 1.0, ff: 1.15, fff: 1.3
    };

    // Фермата удлиняет ноту (и паузу) в полтора-два раза
    var FERMATA_FACTOR = 1.75;
    // Артикуляции: длина звука от полной (остальное - пауза до следующей ноты)
    var STACCATO_FACTOR = 0.5;
    var STACCATISSIMO_FACTOR = 0.3;
    // Дыхание: звук обрывается раньше, чтобы был вдох
    var BREATH_FACTOR = 0.6;

    // Что значит знак динамики: apply - новый постоянный уровень,
    // accent - громче только эта нота, next - постоянный уровень после неё
    function dynamicInfo(raw) {
        var text = String(raw || '').toLowerCase().trim();
        if (!text) return {};
        if (text.indexOf('other:') === 0) {
            var other = text.slice(6);
            if (/^s/.test(other)) return { accent: 1.45 };
            if (/^f/.test(other) && /p/.test(other)) return { accent: 1.2, next: 'p' };
            var match = /^(ppp|pp|p|mp|mf|fff|ff|f)/.exec(other);
            if (match) return { apply: match[1] };
            return {};
        }
        if (text === 'sf' || text === 'fz' || text === 'sfz') return { accent: 1.45 };
        if (text === 'fp') return { accent: 1.25, next: 'p' };
        if (Object.prototype.hasOwnProperty.call(DYNAMIC_LEVELS, text)) return { apply: text };
        return {};
    }

    // План исполнения: для каждого элемента последовательности -
    // level (множитель громкости, 1 - как раньше) и length (доля звука),
    // а также flag удлинения ферматой. Чистая функция: её проверяют тесты.
    function performancePlan(elements) {
        var list = elements || [];
        var levels = [];
        var currentLevel = 1;
        // Тональность по ходу: по ней считаются соседи для орнаментов
        var currentKey = 0;
        var keys = [];

        for (var i = 0; i < list.length; i++) {
            var element = list[i];
            if (typeof element.keyFifths === 'number') currentKey = element.keyFifths;
            keys[i] = currentKey;
            var info = dynamicInfo(element.dynamics);
            if (info.apply) {
                currentLevel = DYNAMIC_LEVELS[info.apply];
                levels[i] = currentLevel;
            } else if (info.accent) {
                levels[i] = currentLevel * info.accent;
            } else {
                levels[i] = currentLevel;
            }
            if (info.next) currentLevel = DYNAMIC_LEVELS[info.next];
        }

        // Вилки: от начала до конца линейно к следующей динамике,
        // а если её нет - на 35% громче (crescendo) или на 25% тише (diminuendo)
        var cumulative = [0];
        for (var b = 0; b < list.length; b++) {
            cumulative.push(cumulative[b] + beatsOf(list[b]));
        }
        for (var w = 0; w < list.length; w++) {
            if (!list[w].wedgeStart) continue;
            var end = w;
            for (var k = w + 1; k < list.length; k++) {
                end = k;
                if (list[k].wedgeStop) break;
            }
            var from = w > 0 ? levels[w - 1] : levels[w];
            var targetLevel = null;
            for (var t = end; t < list.length; t++) {
                if (list[t].dynamics) { targetLevel = levels[t]; break; }
            }
            if (targetLevel === null) {
                targetLevel = from * (list[w].wedgeStart === 'crescendo' ? 1.35 : 0.75);
            }
            // Вилка растёт от начала первой ноты до начала ноты с wedgeStop
            var spanStart = cumulative[w];
            var spanEnd = cumulative[end];
            for (var q = w; q <= end; q++) {
                var share = spanEnd > spanStart
                    ? (cumulative[q] - spanStart) / (spanEnd - spanStart) : 0;
                share = Math.max(0, Math.min(1, share));
                levels[q] = from + (targetLevel - from) * share;
            }
        }

        var plan = [];
        for (var e = 0; e < list.length; e++) {
            var item = list[e];
            var length = 1;
            var arts = item.articulations || [];
            if (arts.indexOf('staccatissimo') >= 0) length = STACCATISSIMO_FACTOR;
            else if (arts.indexOf('staccato') >= 0) length = STACCATO_FACTOR;
            if (item.breathMark) length = Math.min(length, BREATH_FACTOR);
            plan.push({
                level: Math.max(0.05, Math.min(1.5, levels[e] || 1)),
                length: length,
                fermata: !!item.fermata,
                keyFifths: keys[e] || 0
            });
        }
        return plan;
    }

    // Соседняя ступень с учётом ключа: C5 вверх -> D5, B4 вверх с 2 диезами ->
    // C#5. steps: 1 - вверх, -1 - вниз
    function diatonicNeighbor(name, steps, keyFifths) {
        var match = NOTE_RE.exec(String(name || ''));
        if (!match) return name;
        var letters = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
        var letterIndex = letters.indexOf(match[1].toUpperCase());
        if (letterIndex < 0) return name;
        var octave = parseInt(match[3], 10);
        var targetIndex = letterIndex + steps;
        if (targetIndex >= 7) { targetIndex -= 7; octave += 1; }
        if (targetIndex < 0) { targetIndex += 7; octave -= 1; }
        var targetLetter = letters[targetIndex];
        var fifths = Number(keyFifths) || 0;
        var alter = 0;
        if (fifths > 0) {
            var sharpOrder = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
            if (sharpOrder.indexOf(targetLetter) < fifths) alter = 1;
        } else if (fifths < 0) {
            var flatOrder = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
            if (flatOrder.indexOf(targetLetter) < -fifths) alter = -1;
        }
        return targetLetter + (alter > 0 ? '#' : alter < 0 ? 'b' : '') + octave;
    }

    // Орнамент разворачиваем в короткие ноты: трель - чередование с верхним
    // соседом, мордент - основная-верх-основная, группетто - сверху-основная-
    // снизу-основная. Возвращает [{ noteName, start, duration }] или null
    function ornamentSegments(element, seconds, keyFifths) {
        if (!element || element.isRest || !element.noteName || !(seconds > 0)) return null;
        var ornaments = element.ornaments || [];
        if (!ornaments.length) return null;
        var kind = ornaments[0];
        if (kind !== 'trill-mark' && kind !== 'mordent' && kind !== 'inverted-mordent' &&
            kind !== 'turn' && kind !== 'inverted-turn') return null;
        var upper = diatonicNeighbor(element.noteName, 1, keyFifths);
        var lower = diatonicNeighbor(element.noteName, -1, keyFifths);
        var segments = [];

        if (kind === 'trill-mark') {
            // Слишком короткая нота - трель не услышать, играем как написано
            if (seconds < 0.18) return null;
            var count = Math.max(3, Math.min(24, Math.floor(seconds / 0.09)));
            if (count % 2 === 0) count += 1; // нечётное число: конец на основной
            var each = seconds / count;
            for (var i = 0; i < count; i++) {
                segments.push({
                    noteName: i % 2 ? upper : element.noteName,
                    start: i * each,
                    duration: each * 0.95
                });
            }
            return segments;
        }

        // Мордент и группетто: быстрая фигура в начале, дальше тянется основная
        var roles;
        if (kind === 'mordent') roles = ['main', 'upper', 'main'];
        else if (kind === 'inverted-mordent') roles = ['main', 'lower', 'main'];
        else roles = ['upper', 'main', 'lower', 'main'];
        var quick = Math.min(seconds * 0.6, 0.36);
        if (quick < 0.1) return null;
        var piece = quick / roles.length;
        roles.forEach(function (role, index) {
            var noteName = role === 'upper' ? upper : (role === 'lower' ? lower : element.noteName);
            segments.push({
                noteName: noteName,
                start: index * piece,
                duration: index === roles.length - 1 ? seconds - index * piece : piece * 0.95
            });
        });
        return segments;
    }

    // Позиция в порядке воспроизведения первой ноты с меткой segno/coda
    function findMarkPosition(order, list, field, value) {
        for (var i = 0; i < order.length; i++) {
            var element = list[order[i]];
            if (String(element[field]) === String(value)) return i;
        }
        return -1;
    }

    // Переходы D.C./D.S./Fine/Coda поверх готового порядка: каждый переход
    // срабатывает один раз, Fine останавливает только после перехода
    function applyNavigation(order, list) {
        var navigated = [];
        var fired = {};
        var jumped = false;
        var position = 0;
        var guard = order.length * 6 + 64;

        // Элемент с переходом может стоять в репризе и встретиться дважды:
        // переход делаем только на последнем его проходе
        var lastPosition = {};
        for (var p = 0; p < order.length; p++) lastPosition[order[p]] = p;

        while (position >= 0 && position < order.length && guard-- > 0) {
            var element = list[order[position]];
            var isLast = lastPosition[order[position]] === position;
            navigated.push(order[position]);

            if (element.dacapo && !fired.dacapo && isLast) {
                fired.dacapo = true;
                jumped = true;
                position = 0;
                continue;
            }
            if (element.dalsegno && !fired.dalsegno && isLast) {
                fired.dalsegno = true;
                jumped = true;
                var segno = findMarkPosition(order, list, 'segnoMark', element.dalsegno);
                position = segno >= 0 ? segno : position + 1;
                continue;
            }
            if (element.tocoda && !fired.tocoda && jumped && isLast) {
                fired.tocoda = true;
                var coda = findMarkPosition(order, list, 'codaMark', element.tocoda);
                position = coda >= 0 ? coda : position + 1;
                continue;
            }
            if (element.fine && jumped) break;

            position++;
        }

        return navigated;
    }

    // Порядок индексов для воспроизведения: участок репризы играется дважды,
    // а при концовках каждый проход играет свою концовку: 1-й проход - 1-ю,
    // 2-й - вторую; первая на втором проходе пропускается.
    function buildPlaybackOrder(elements) {
        var list = elements || [];
        var pairs = computeRepeatPairs(list);
        var groups = groupVoltas(computeVoltaRanges(list));
        var repeatFrom = {};

        pairs.forEach(function (pair) {
            repeatFrom[pair.end] = pair.start;
        });

        // Какие концовки относятся к репризе: группа, в которую попал её конец
        var pairGroup = {};
        pairs.forEach(function (pair) {
            var group = voltaGroupAt(groups, pair.end);
            if (group) pairGroup[pair.end] = group;
        });

        function voltaCount(group) {
            var max = 0;
            group.ranges.forEach(function (range) {
                var number = parseInt(range.number, 10) || 0;
                if (number > max) max = number;
            });
            return Math.max(2, max);
        }

        var order = [];
        var used = {};
        var index = 0;
        var guard = list.length * 8 + 64; // страховка от зацикливания
        var active = null; // { group: ..., pass: n, count: total }

        while (index < list.length && guard-- > 0) {
            var group = voltaGroupAt(groups, index);

            if (group) {
                var range = voltaRangeAt(group, index);
                var pass = (active && active.group === group) ? active.pass : 1;
                var number = parseInt(range.number, 10) || 0;

                // Не наша концовка: этот проход её не играет
                if (number !== pass) {
                    index = range.end + 1;
                    continue;
                }

                order.push(index);

                if (index === range.end) {
                    var count = voltaCount(group);
                    var pair = pairs.filter(function (item) {
                        return item.end === range.end || (item.end >= group.start && item.end <= group.end);
                    })[0] || null;

                    if (pair && pass + 1 <= count) {
                        active = { group: group, pass: pass + 1, count: count };
                        index = pair.start;
                    } else {
                        active = null;
                        index = group.end + 1;
                    }
                    continue;
                }

                index++;
                continue;
            }

            order.push(index);

            if (Object.prototype.hasOwnProperty.call(repeatFrom, index) && !used[index]) {
                used[index] = true;
                var ending = pairGroup[index];
                if (ending) {
                    // У репризы есть концовки: второй проход играет вторую
                    active = { group: ending, pass: 2, count: voltaCount(ending) };
                }
                index = repeatFrom[index];
                continue;
            }

            index++;
        }

        // Переходы D.C./D.S./Fine/Coda
        return applyNavigation(order, list);
    }

    // Готовая последовательность элементов для проигрывателя
    function buildSequence(elements) {
        var list = elements || [];
        return buildPlaybackOrder(list).map(function (index) {
            return list[index];
        });
    }

    function audioSupported() {
        return typeof window !== 'undefined' && !!(window.AudioContext || window.webkitAudioContext);
    }

    // Кадр отрисовки: в браузере requestAnimationFrame, в Node - таймер
    function requestFrame(callback) {
        if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(callback);
        return setTimeout(callback, 16);
    }

    function MelodyPlayer() {
        this.ctx = null;
        this.master = null;
        this.voices = [];
        this.timers = [];
        this.playing = false;
    this.frame = null;
    this.transpose = 0; // сдвиг инструмента в полутонах
    this.timeline = [];
    }

    MelodyPlayer.prototype.ensureContext = function () {
        if (this.ctx) return this.ctx;
        if (!audioSupported()) return null;
        var Ctor = window.AudioContext || window.webkitAudioContext;

        // interactive просит маленький буфер: чем меньше задержка вывода,
        // тем ближе подсветка к тому, что слышно
        try {
            this.ctx = new Ctor({ latencyHint: 'interactive' });
        } catch (error) {
            this.ctx = new Ctor();
        }
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.45;

        // Метроном идёт через свою громкость: его можно приглушить,
        // не трогая громкость самой мелодии
        this.metronomeGain = this.ctx.createGain();
        this.metronomeGain.gain.value = 0.6;
        this.metronomeGain.connect(this.master);
        this.master.connect(this.ctx.destination);
        return this.ctx;
    };

    // Одна нота: две расстроенные пилы через фильтр, огибающая и вибрато.
    // level - доля громкости (0..1): так озвучивание ноты при правке слушается
    // ползунка основной линии
    MelodyPlayer.prototype.scheduleNote = function (frequency, startAt, durationSec, destination, level) {
        var ctx = this.ctx;

        // Время никогда не уходит в прошлое и не бывает отрицательным:
        // на таком значении браузер выбрасывает RangeError и порция нот
        // остаётся непоставленной - звук вставал на одном месте
        var safeStart = Number(startAt);
        if (!isFinite(safeStart)) safeStart = ctx.currentTime;
        startAt = Math.max(safeStart, ctx.currentTime + 0.001);

        var safeDuration = Number(durationSec);
        if (!isFinite(safeDuration) || safeDuration <= 0) safeDuration = 0.05;
        durationSec = Math.max(0.05, safeDuration);

        var attack = 0.025;
        var release = 0.09;
        var end = startAt + durationSec;
        // Динамика бывает громче базовой (f, ff, fff, акценты) - до 1.5
        var volume = level === undefined ? 1 : Math.max(0, Math.min(1.5, Number(level) || 0));
        var peak = 0.3 * volume;

        var osc1 = ctx.createOscillator();
        var osc2 = ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc2.type = 'triangle';
        osc1.frequency.value = frequency;
        osc2.frequency.value = frequency * 1.006;

        var filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = Math.min(7000, frequency * 6);
        filter.Q.value = 2.5;

        var gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, startAt);
        gain.gain.exponentialRampToValueAtTime(peak, startAt + attack);
        gain.gain.exponentialRampToValueAtTime(peak * 0.72, startAt + attack + 0.06);
        gain.gain.setTargetAtTime(0.0001, Math.max(startAt + attack + 0.07, end - release), 0.035);

        var lfo = ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = 5.2;
        var lfoGain = ctx.createGain();
        lfoGain.gain.value = frequency * 0.005;
        lfo.connect(lfoGain);
        lfoGain.connect(osc1.frequency);
        lfoGain.connect(osc2.frequency);

        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(gain);
        gain.connect(destination || this.master);

        var stopAt = end + 0.2;
        osc1.start(startAt);
        osc2.start(startAt);
        lfo.start(startAt);
        osc1.stop(stopAt);
        osc2.stop(stopAt);
        lfo.stop(stopAt);

        var voices = [osc1, osc2, lfo];
        // Отзвучавший голос убираем из списка: иначе за длинную пьесу в нём
        // копятся тысячи уже остановленных узлов, растёт память и появляются
        // паузы - ближе к концу проигрывание начинает заикаться
        this.trackVoices(voices);

        // Возвращаем голоса: вызывающий может погасить звук раньше срока
        return voices;
    };

    // Держим в списке только звучащие голоса: как только узел отзвучал,
    // он исчезает из списка и может быть собран сборщиком мусора
    MelodyPlayer.prototype.trackVoices = function (voices) {
        var self = this;

        voices.forEach(function (voice) {
            if (!voice) return;

            voice.onended = function () {
                var index = self.voices.indexOf(voice);
                if (index >= 0) self.voices.splice(index, 1);
            };
        });

        this.voices.push.apply(this.voices, voices);
    };

    // elements: [{ noteName, duration, dotted, isRest }], handlers: { onElement, onEnd, onUnsupported }
    // options: { leadIn, tailMs } - пауза перед началом и после конца в секундах и миллисекундах.
    // Для повтора по кругу их задают нулевыми, чтобы круг начинался без разрыва.
    // Сколько времени проходит от планирования звука до его звучания.
    // Chrome отдаёт baseLatency и outputLatency; если их нет - считаем ноль.
    MelodyPlayer.prototype.outputLag = function () {
        if (!this.ctx) return 0;
        var base = typeof this.ctx.baseLatency === 'number' ? this.ctx.baseLatency : 0;
        var output = typeof this.ctx.outputLatency === 'number' ? this.ctx.outputLatency : 0;
        return base + output;
    };
    // Щелчок метронома: короткий тик, у сильной доли выше и громче
    MelodyPlayer.prototype.scheduleClick = function (startAt, accent, destination) {
        var ctx = this.ctx;
        if (!ctx) return;

        // Как и у нот: время щелчка не может быть в прошлом
        var safeStart = Number(startAt);
        if (!isFinite(safeStart)) safeStart = ctx.currentTime;
        startAt = Math.max(safeStart, ctx.currentTime + 0.001);

        var osc = ctx.createOscillator();
        var gain = ctx.createGain();

        osc.type = 'square';
        osc.frequency.value = accent ? 1600 : 1000;

        var peak = accent ? 0.35 : 0.2;
        gain.gain.setValueAtTime(0.0001, startAt);
        gain.gain.exponentialRampToValueAtTime(peak, startAt + 0.002);
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.05);

        osc.connect(gain);
        gain.connect(destination || this.metronomeGain || this.master);

        osc.start(startAt);
        osc.stop(startAt + 0.08);
        this.trackVoices([osc]);
    };

    // Громкость метронома: 0..1
    MelodyPlayer.prototype.setMetronomeVolume = function (value) {
        this.metronomeVolume = Math.max(0, Math.min(1, value));
        this.applyMetronomeGain();
    };

    // Кнопка отключения метронома: щелчки приглушаются узлом, поэтому
    // включать и выключать можно во время игры
    // === Аудио-аккомпанемент ===
    // Файл (mp3, wav, ogg) играется вместе с мелодией. Своей сетки у него нет:
    // он привязан к долям мелодии, поэтому подходит, когда темп выставлен
    // по длине файла. Зацикливание и фрагмент пересчитываются в секунды

    // Дорожка: буфер нужен для точной постановки, ссылка на файл - чтобы
    // играть через <audio>: только он умеет менять скорость без смены высоты
    MelodyPlayer.prototype.setAudioTrack = function (buffer, name, extra) {
        var options = extra || {};
        this.audioTrack = (buffer || options.url) ? {
            buffer: buffer || null,
            name: name || '',
            url: options.url || null,
            duration: options.duration || (buffer ? buffer.duration : 0)
        } : null;
        if (!this.audioTrack) this.stopAudioElement();
        return this.audioTrack;
    };

    MelodyPlayer.prototype.hasAudioTrack = function () {
        return !!(this.audioTrack && (this.audioTrack.buffer || this.audioTrack.url));
    };

    // Настройки дорожки: сдвиги в миллисекундах и скорость в долях единицы
    MelodyPlayer.prototype.setAudioSettings = function (settings) {
        var source = settings || {};
        // Сдвиги бывают и отрицательными: минус в начале - запись вступает
        // позже мелодии, минус в конце - доигрывает хвост
        var clampShift = function (value) {
            return Math.max(-60000, Math.min(60000, Math.round(Number(value) || 0)));
        };
        this.audioSettings = {
            startMs: clampShift(source.startMs),
            endMs: clampShift(source.endMs),
            rate: Math.max(0.5, Math.min(1.5, Number(source.rate) || 1))
        };
        return this.audioSettings;
    };

    MelodyPlayer.prototype.audioSettingsOrDefault = function () {
        if (!this.audioSettings) this.setAudioSettings(null);
        return this.audioSettings;
    };

    // Элемент <audio> на файл: один на дорожку, иначе MediaElementSource
    // нельзя создать второй раз для того же элемента
    MelodyPlayer.prototype.audioElementFor = function (url) {
        if (!url || typeof Audio !== 'function') return null;
        if (this.audioElement && this.audioElementUrl === url) return this.audioElement;

        if (!this.audioElement) {
            this.audioElement = new Audio();
            this.audioElement.preload = 'auto';
        }
        this.audioElementUrl = url;
        this.audioElement.src = url;
        return this.audioElement;
    };

    MelodyPlayer.prototype.connectAudioElement = function (element, destination) {
        if (!this.ctx || typeof this.ctx.createMediaElementSource !== 'function') return false;
        if (!this.audioSourceNode) {
            try {
                this.audioSourceNode = this.ctx.createMediaElementSource(element);
            } catch (error) {
                this.audioSourceNode = null;
                return false;
            }
        }
        try { this.audioSourceNode.disconnect(); } catch (error) { /* не был подключён */ }
        this.audioSourceNode.connect(destination);
        return true;
    };

    MelodyPlayer.prototype.stopAudioElement = function () {
        if (this.audioElement) {
            try { this.audioElement.pause(); } catch (error) { /* уже стоит */ }
        }
    };

    // Куcок дорожки: с секунды fromSeconds, длиной lengthSeconds, начиная
    // со времени startAt. Играет через громкость сопровождения, поэтому
    // ползунок и кнопка отключения действуют и на файл.
    // Скорость меняем только через <audio> с preservesPitch: у буферного
    // источника playbackRate меняет и высоту тона, а этого быть не должно
    MelodyPlayer.prototype.scheduleAudioTrack = function (fromSeconds, lengthSeconds, startAt) {
        if (!this.hasAudioTrack() || !this.ctx) return null;

        var destination = this.accompanimentBus ? this.accompanimentBus.master : this.master;
        if (!destination) return null;

        var track = this.audioTrack;
        var settings = this.audioSettingsOrDefault();
        var duration = track.duration || (track.buffer ? track.buffer.duration : 0);

        // Сдвиг начала: плюс - пропустить начало записи, минус - начать
        // запись позже мелодии (мелодия идёт одна)
        var rawStart = settings.startMs / 1000 + (Number(fromSeconds) || 0);
        var lateStart = rawStart < 0 ? -rawStart : 0;
        var startPos = Math.max(0, rawStart);

        // Сдвиг конца: плюс - не доигрывать конец, минус - доиграть хвост
        // записи после конца мелодии (limit тогда уходит за конец файла)
        var limit = duration > 0 ? Math.max(0, duration - settings.endMs / 1000) : 0;
        var tailSeconds = settings.endMs < 0 ? -settings.endMs / 1000 : 0;
        var scoreLength = Math.max(0.05, Number(lengthSeconds) || 0);

        if (track.url && typeof Audio === 'function') {
            var element = this.audioElementFor(track.url);
            if (element && this.connectAudioElement(element, destination)) {
                var self = this;
                var rate = settings.rate;

                // preservesPitch - растяжение времени без смены высоты
                element.playbackRate = rate;
                if ('preservesPitch' in element) element.preservesPitch = true;
                if ('mozPreservesPitch' in element) element.mozPreservesPitch = true;

                try {
                    element.currentTime = Math.min(startPos, Math.max(0, duration - 0.05));
                } catch (error) { /* ещё не готов */ }

                var delay = Math.max(0, (Number(startAt) || this.ctx.currentTime) - this.ctx.currentTime) + lateStart;
                var limitMs = limit > startPos ? (limit - startPos) / rate * 1000 : scoreLength * 1000;
                // Хвост записи тоже считаем: при минусе в «Конце» он играет
                var wantedMs = (scoreLength + tailSeconds) / rate * 1000;
                var playMs = Math.max(50, Math.min(wantedMs, limitMs));

                try { element.pause(); } catch (error) { /* уже стоит */ }

                var startTimer = setTimeout(function () {
                    if (!self.playing) return;
                    var promise = element.play();
                    if (promise && promise.catch) {
                        promise.catch(function (error) {
                            self.lastAudioError = String(error && error.message || error);
                        });
                    }
                }, delay * 1000);
                this.timers.push(startTimer);

                var stopTimer = setTimeout(function () {
                    self.stopAudioElement();
                }, delay * 1000 + playMs);
                this.timers.push(stopTimer);

                return element;
            }
        }

        // Запасной путь: буфер напрямую. Скорость здесь не меняем - высота
        // тона поехала бы вместе с ней
        if (!track.buffer) return null;
        var buffer = track.buffer;
        var offset = Math.max(0, Math.min(startPos, Math.max(0, buffer.duration - 0.02)));
        var length = Math.max(0.05, Math.min(scoreLength, (limit > offset ? limit : buffer.duration) - offset));

        var source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(destination);

        var when = Math.max(Number(startAt) || 0, this.ctx.currentTime + 0.001) + lateStart;
        source.start(when, offset, length);
        this.trackVoices([source]);

        return source;
    };

    MelodyPlayer.prototype.applyMetronomeGain = function () {
        if (!this.metronomeGain) return;
        var volume = this.metronomeVolume === undefined ? 0.6 : Number(this.metronomeVolume) || 0;
        this.metronomeGain.gain.value = this.metronomeMuted ? 0 : volume;
    };

    MelodyPlayer.prototype.setMetronomeMuted = function (muted) {
        this.metronomeMuted = !!muted;
        this.applyMetronomeGain();
    };

    // Включение метронома во время игры: щелчки пойдут с ближайшей доли,
    // даже если при запуске метроном был выключен
    MelodyPlayer.prototype.setMetronomeLive = function (enabled) {
        this.metronomeLive = !!enabled;
        this.metronomeMuted = !this.metronomeLive;
        this.applyMetronomeGain();
    };

    // Щелчки отсчёта. accentFirst - ударять первую долю: отсчёт длиной в такт
    // начинается с сильной доли, и по ней проще поймать начало
    MelodyPlayer.prototype.countInClicks = function (count, secondsEach, accentFirst) {
        var ctx = this.ensureContext();
        if (!ctx) return;

        if (ctx.state === 'suspended' && ctx.resume) ctx.resume();

        var step = secondsEach > 0 ? secondsEach : 1;
        var start = ctx.currentTime + 0.05;

        for (var i = 0; i < count; i++) {
            var accent = accentFirst ? i === 0 : i === count - 1;
            this.scheduleClick(start + i * step, accent);
        }
    };

    // Сдвиг инструмента: ноты и аппликатуры не меняются, меняется только звук
    MelodyPlayer.prototype.setTranspose = function (semitones) {
        this.transpose = Number(semitones) || 0;
    };

    // Отдельный сдвиг сопровождения. Складывается с общим: общий сдвиг
    // двигает всю пьесу вместе с сопровождением, а этот - только его
    MelodyPlayer.prototype.setAccompanimentTranspose = function (semitones) {
        this.accompanimentTranspose = Number(semitones) || 0;
    };

    MelodyPlayer.prototype.play = function (elements, tempo, handlers, options) {
        handlers = handlers || {};
        options = options || {};
        this.stop();

        var ctx = this.ensureContext();
        if (!ctx) {
            if (handlers.onUnsupported) handlers.onUnsupported();
            return false;
        }
        if (ctx.state === 'suspended' && ctx.resume) ctx.resume();

        var self = this;
        var leadIn = options.leadIn === undefined ? 0.15 : options.leadIn;
        var tailMs = options.tailMs === undefined ? 120 : options.tailMs;
        var cursor = ctx.currentTime + leadIn;
        var list = elements || [];

        // Запоминаем, что и как играем: понадобится для перепланирования на лету
        this.lastPlay = { elements: list, tempo: tempo, handlers: handlers, options: options };

        this.playing = true;

        // Расписание: что когда звучит. Подсветку ведём по тем же временам,
        // но по звуковым часам, а не по setTimeout
        var timeline = [];

        // Связанные лигой ноты звучат одним протянутым звуком: вторую не
        // ударяем, а продлеваем первую. Цепочка из трёх и более тоже
        // Слой «как играть»: громкость динамики, вилки, артикуляции,
        // ферматы и дыхание считаем по всей последовательности сразу
        var performance = performancePlan(list);
        var plan = list.map(function (element, index) {
            var seconds = secondsFor(element, tempo);
            if (element.fermata) seconds *= FERMATA_FACTOR;
            return {
                element: element,
                seconds: seconds,
                skip: false,
                head: null,
                lengthFactor: performance[index] ? performance[index].length : 1,
                level: performance[index] ? performance[index].level : 1,
                keyFifths: performance[index] ? (performance[index].keyFifths || 0) : 0
            };
        });

        for (var p = 0; p + 1 < plan.length; p++) {
            var head = plan[p];
            var tail = plan[p + 1];
            if (!head.element.tiedToNext || head.element.isRest || tail.element.isRest) continue;
            if (head.element.noteName !== tail.element.noteName) continue;

            var voice = head.skip && head.head ? head.head : head;
            voice.seconds += tail.seconds;
            tail.skip = true;
            tail.head = voice;
        }

        // Фразировочная лига: где она открыта, ноты переходят одна в другую
        // без разрыва. Последняя нота лиги закрывается обычным образом
        var slurOpen = false;
        var slurJoined = plan.map(function (item) {
            if (item.element.slurStart) slurOpen = true;
            var joined = slurOpen && !item.element.slurEnd;
            if (item.element.slurEnd) slurOpen = false;
            return joined;
        });

        // Аккомпанемент: ноты сопровождения играются по абсолютному времени.
        // Он написан в концертной высоте, поэтому сдвиг инструмента к нему
        // не применяется
        var startCursor = cursor;
        var secondsPerBeat = 60 / (tempo > 0 ? tempo : 80);

        // Сопровождение планируем ПОРЦИЯМИ, по две секунды вперёд.
        // Если запланировать все ноты сразу (в файле их бывает больше трёх
        // тысяч), звуковая система браузера не справляется и замолкает
        // весь звук - и мелодия тоже
        var accNotes = (options.accompaniment || []).slice().sort(function (a, b) {
            return (a.startBeat || 0) - (b.startBeat || 0);
        });
        var accIndex = 0;
        // Если играем с выбранной ноты, сопровождение должно начаться с того же
        // места. Его времена абсолютные от начала пьесы, поэтому вычитаем сдвиг
        var accFromBeat = Number(options.accompanimentFromBeat) || 0;

        // Общая громкость сопровождения и отдельная на каждую дорожку.
        // Это узлы усиления: сколько бы дорожек ни было, нагрузка копеечная
        var accMasterGain = ctx.createGain();
        this.accompanimentVolume = options.accompanimentVolume === undefined
            ? 1 : Number(options.accompanimentVolume);
        this.accompanimentMuted = !!options.muteAccompaniment;
        accMasterGain.gain.value = this.accompanimentMuted ? 0 : this.accompanimentVolume;
        accMasterGain.connect(this.master);
        this.accompanimentBus = { master: accMasterGain, tracks: {} };

        // Основная линия тоже через свой узел: тогда галочку «звук основной»
        // можно переключать во время игры. Раньше при снятой галочке ноты
        // не ставились вовсе, и включить её в середине пьесы было нечем
        this.mainMuted = !!options.muteMain;
        // Громкость основной линии - своя, отдельно от сопровождения
        this.mainVolume = options.mainVolume === undefined
            ? 1
            : Math.max(0, Math.min(1, Number(options.mainVolume) || 0));
        this.melodyBus = ctx.createGain();
        this.melodyBus.gain.value = this.mainMuted ? 0 : this.mainVolume;
        this.melodyBus.connect(this.master);

        function trackBus(trackIndex, trackName) {
            var key = String(trackIndex === undefined || trackIndex === null ? trackName || '0' : trackIndex);
            var existing = self.accompanimentBus.tracks[key];
            if (existing) return existing;

            var settings = (options.accompanimentTracks || {})[key] || {};
            var node = ctx.createGain();
            var bus = {
                key: key,
                name: trackName || key,
                gain: node,
                volume: settings.volume === undefined ? 1 : Number(settings.volume),
                muted: !!settings.muted
            };
            bus.gain.gain.value = bus.muted ? 0 : bus.volume;
            node.connect(accMasterGain);
            self.accompanimentBus.tracks[key] = bus;
            return bus;
        }

        function scheduleAccompanimentPortion() {
            // После остановки не досылаем: иначе сопровождение звучит ещё
            // полсекунды-секунду после конца, «догоняя» остановленную игру
            if (!self.playing) return;

            // Галочка «звук сопровождения» глушит громкость, а не пропускает
            // ноты. Пропущенные ноты терялись навсегда: снял галочку - тишина,
            // поставил обратно - и включать уже нечего.
            // Состояние берём своё, а не из разметки: страница не обязана
            // знать про эти узлы, да и в проверках разметки может не быть
            self.setAccompanimentMuted(!!self.accompanimentMuted);

            var horizon = ctx.currentTime + 2.0;
            while (accIndex < accNotes.length) {
                var note = accNotes[accIndex];
                var noteBeat = (note.startBeat || 0);
                // Ноты до места старта пропускаем
                if (noteBeat + (note.beats || 0) <= accFromBeat) {
                    accIndex++;
                    continue;
                }

                // Нота могла начаться ДО места старта и ещё звучать (например,
                // длинный аккорд на стыке фрагмента). Такое начало уходило
                // в прошлое, вплоть до отрицательного времени, и браузер падал
                // на setValueAtTime - вместе с падением вставала вся порция.
                // Играем её с места старта, укоротив на уже прошедшую часть
                var offsetBeats = noteBeat - accFromBeat;
                var startAt = startCursor;
                var noteSeconds = (note.beats || 1) * secondsPerBeat;

                if (offsetBeats >= 0) {
                    startAt = startCursor + offsetBeats * secondsPerBeat;
                } else {
                    noteSeconds = Math.max(0.05, noteSeconds + offsetBeats * secondsPerBeat);
                }

                if (startAt > horizon) break;
                accIndex++;

                // Ударные: своего барабанного звука нет, играем щелчками.
                // Бочка и малый - с ударением, тарелки - коротко.
                // Заглушённая дорожка не пропускается, а идёт с нулевой
                // громкостью: иначе снятая и возвращённая галочка теряла ноты
                var bus = trackBus(note.trackIndex, note.trackName);

                if (note.drum) {
                    var kind = Number(note.midi) || 0;
                    var accent = (kind === 35 || kind === 36 || kind === 38 || kind === 40);
                    self.scheduleClick(startAt, accent, bus.gain);
                    continue;
                }

                // Сдвиг сопровождения. Сдвиг инструмента к нему НЕ применяется:
                // сопровождение двигается только кнопками «Все вверх» и «Все вниз»
                // и полем «Сдвиг сопровождения»
                var shift = self.accompanimentTranspose || 0;
                var frequency = 440 * Math.pow(2, (note.midi + shift - 69) / 12);
                self.scheduleNote(frequency, startAt, noteSeconds * 0.98, bus.gain);
            }
            if (accIndex < accNotes.length) {
                // Таймер кладём в общий список: stop() его очистит
                self.accompanimentTimer = setTimeout(scheduleAccompanimentPortion, 500);
                self.timers.push(self.accompanimentTimer);
            }
        }

        // Сопровождение ставим всегда, а слышно его или нет - решает громкость.
        // Раньше при снятой галочке планировщик не запускался совсем, и
        // поставленная обратно галочка ничего не включала
        if (accNotes.length) {
            scheduleAccompanimentPortion();
        }

        // Расписание строим целиком сразу: это только числа, дешево. А звук
        // ставим порциями, как и сопровождение: у длинной пьесы нот бывает
        // под тысячу, и постановка всех сразу занимает главный поток на
        // сотни миллисекунд - замерено 378 мс на 195 нотах
        var beatCursor = 0;
        plan.forEach(function (item, index) {
            var element = item.element;
            timeline.push({
                index: index,
                element: element,
                startAt: cursor,
                seconds: item.seconds,
                // Доля от начала последовательности: по ней видно, откуда
                // продолжать, если темп или звук меняют во время игры
                beat: beatCursor,
                // Связанная нота продолжает звук предыдущей: её не ударяем
                skip: item.skip,
                // Под лигой нота звучит всю длительность, без разрыва
                joined: slurJoined[index] || (slurJoined[index - 1] && !element.slurEnd && index > 0),
                // Артикуляция/дыхание сокращают звук, динамика меняет громкость
                lengthFactor: item.lengthFactor === undefined ? 1 : item.lengthFactor,
                level: item.level === undefined ? 1 : item.level,
                keyFifths: item.keyFifths || 0
            });
            // Время идёт по исходным длительностям: лига меняет звук, не такт
            beatCursor += beatsOf(element);
            cursor += secondsFor(element, tempo);
        });

        var melodyIndex = 0;

        // Метроном тоже ставим порциями: щелчков на всю пьесу бывает под четыре
        // сотни, и разом они занимали главный поток сильнее, чем ноты
        var beatSeconds = 60 / (tempo > 0 ? tempo : 80);
        var beatsPerBar = options.beatsPerBar > 0 ? options.beatsPerBar : 4;
        // Метроном можно включить и в середине игры: тогда он начинает
        // отсчитывать с ближайшей доли, а не только со следующего запуска
        this.metronomeLive = !!options.metronome;
        this.metronomeMuted = !this.metronomeLive;
        this.applyMetronomeGain();
        var metronomeStart = ctx.currentTime + leadIn;
        var metronomeTotal = Math.round((cursor - metronomeStart) / beatSeconds);
        var metronomeBeat = 0;

        function scheduleMelodyPortion() {
            if (!self.playing) return;
            var horizon = ctx.currentTime + 2.0;

            // Одна плохая нота не должна останавливать проигрывание: раньше
            // исключение внутри порции обрывало всю цепочку, а звук замолкал
            try {
                while (melodyIndex < timeline.length) {
                    var step = timeline[melodyIndex];
                    if (step.startAt > horizon) break;
                    melodyIndex++;

                    // Основную линию можно выключить: подсветка при этом работает,
                    // потому что она идёт по времени, а не по звуку
                    if (step.skip || step.element.isRest) continue;
                    var frequency = noteToFrequency(step.element.noteName, self.transpose);
                    if (!frequency) continue;

                    if (step.element.isGrace) {
                        // Форшлаг звучит коротко и до своей ноты: иначе он
                        // совпал бы с ней и превратился в аккорд
                        var graceStart = Math.max(ctx.currentTime, step.startAt - 0.09);
                        self.scheduleNote(frequency, graceStart, Math.min(0.09, step.startAt - graceStart + 0.05), self.melodyBus);
                        continue;
                    }

                    // Орнамент: трель, мордент, группетто - разворачиваем
                    // в короткие ноты; длительность и такт не меняются
                    var noteSeconds = step.seconds * (step.joined ? 1 : 0.92) *
                        (step.lengthFactor || 1);
                    var ornament = step.joined ? null
                        : ornamentSegments(step.element, noteSeconds, step.keyFifths);
                    if (ornament) {
                        ornament.forEach(function (part) {
                            var partFrequency = noteToFrequency(part.noteName, self.transpose);
                            if (!partFrequency) return;
                            self.scheduleNote(partFrequency, step.startAt + part.start,
                                Math.max(0.05, part.duration), self.melodyBus, step.level);
                        });
                        continue;
                    }

                    self.scheduleNote(frequency, step.startAt, noteSeconds,
                        self.melodyBus, step.level);
                }

                if (self.metronomeLive) {
                    // Догоняем текущую долю: если метроном включили в середине игры,
                    // щелчки начинаются с ближайшей доли, а не с начала пьесы
                    var nowBeat = Math.floor((ctx.currentTime - metronomeStart) / beatSeconds);
                    if (metronomeBeat < nowBeat) metronomeBeat = nowBeat + 1;

                    while (metronomeBeat <= metronomeTotal) {
                        var clickAt = metronomeStart + metronomeBeat * beatSeconds;
                        if (clickAt > horizon) break;
                        self.scheduleClick(clickAt, metronomeBeat % beatsPerBar === 0);
                        metronomeBeat++;
                    }
                }
            } catch (error) {
                self.lastScheduleError = String(error && error.message || error);
            }

            var melodyLeft = melodyIndex < timeline.length;
            var metronomeLeft = self.metronomeLive && metronomeBeat <= metronomeTotal;
            if (melodyLeft || metronomeLeft) {
                self.timers.push(setTimeout(scheduleMelodyPortion, 500));
            }
        }

        scheduleMelodyPortion();

        this.timeline = timeline;
        this.timelineIndex = 0;
        this.endsAt = cursor + tailMs / 1000;

        // Аудио-аккомпанемент ставим после расчёта длины мелодии: длительность
        // берём из cursor, а он к этому месту уже досчитан до конца
        if (options.audioTrack) {
            // Ссылку на файл передаём вместе с буфером: без неё дорожка
            // играла бы буфером, а скорость у него меняет и высоту тона
            this.setAudioTrack(options.audioTrack, options.audioTrackName, {
                url: options.audioTrackUrl,
                duration: options.audioTrackDuration
            });
        }
        if (options.audioSettings) this.setAudioSettings(options.audioSettings);
        if (this.hasAudioTrack()) {
            var audioFromSeconds = accFromBeat * secondsPerBeat;
            var audioLengthSeconds = Math.max(0.05, cursor - startCursor);
            this.scheduleAudioTrack(audioFromSeconds, audioLengthSeconds, startCursor);
        }

        // Смотрим на звуковые часы в каждом кадре: тогда подсветка отстаёт от
        // звука не больше чем на кадр, и её не сдвигает работа главного потока
        var tick = function () {
            if (!self.playing) return;

            var now = self.ctx ? self.ctx.currentTime : 0;

            // Поправку на задержку вывода не применяем: наблюдение на планшете
            // показало отставание подсветки, а не спешку. Причина отставания -
            // занятый главный поток, и лечится она разгрузкой кадра
            var heard = now;

            while (self.timelineIndex < timeline.length &&
                   timeline[self.timelineIndex].startAt <= heard) {
                var step = timeline[self.timelineIndex];
                self.timelineIndex++;
                if (handlers.onElement) handlers.onElement(step.index, step.element);
            }

            if (heard >= self.endsAt) {
                self.playing = false;
                self.frame = null;
                if (handlers.onEnd) handlers.onEnd();
                return;
            }

            self.frame = requestFrame(tick);
        };

        this.frame = requestFrame(tick);

        return true;
    };

    // Перепланировать остаток мелодии на лету: меняется сдвиг, темп или и то
    // и другое. Текущая нота обрывается - это осознанная плата за то, что
    // изменения слышны сразу, а не после остановки.
    // Можно вызвать числом (только сдвиг) или объектом { semitones, tempo }.
    MelodyPlayer.prototype.replan = function (changes) {
        if (!this.playing || !this.lastPlay) return false;

        var semitones = typeof changes === 'number' ? changes : (changes && changes.semitones);
        var tempo = (changes && typeof changes === 'object') ? Number(changes.tempo) || 0 : 0;

        // Сдвиг запоминаем в любом случае: иначе состояние плеера разойдётся
        // с настройками, и следующая смена снова вызовет перепланирование
        if (semitones !== undefined && semitones !== null) this.setTranspose(semitones);

        var rest = this.lastPlay.elements.slice(this.timelineIndex || 0);
        if (!rest.length) return false;

        var handlers = this.lastPlay.handlers;
        // Галочки звука могли переключить во время игры: переносим их текущее
        // состояние, иначе перепланирование вернуло бы старое
        var options = Object.assign({}, this.lastPlay.options, {
            muteMain: !!this.mainMuted,
            muteAccompaniment: !!this.accompanimentMuted,
            mainVolume: this.mainVolume,
            metronome: !!this.metronomeLive
        });

        // Сопровождение продолжает с текущего места, а не с начала пьесы
        var step = this.timeline && this.timeline[this.timelineIndex || 0];
        if (step && typeof step.beat === 'number') {
            options.accompanimentFromBeat = (Number(options.accompanimentFromBeat) || 0) + step.beat;
        }

        var nextTempo = tempo > 0 ? tempo : this.lastPlay.tempo;
        this.play(rest, nextTempo, handlers, options);

        return true;
    };

    // Громкость сопровождения целиком и по дорожкам. Действует сразу,
    // в том числе во время игры: меняются значения узлов, ноты не трогаются
    MelodyPlayer.prototype.applyAccompanimentGain = function () {
        if (!this.accompanimentBus || !this.accompanimentBus.master) return;
        var volume = this.accompanimentVolume === undefined ? 1 : Number(this.accompanimentVolume) || 0;
        this.accompanimentBus.master.gain.value = this.accompanimentMuted ? 0 : volume;
    };

    MelodyPlayer.prototype.setAccompanimentVolume = function (value) {
        this.accompanimentVolume = Math.max(0, Math.min(1, Number(value) || 0));
        this.applyAccompanimentGain();
    };

    // Галочка «звук сопровождения». Именно громкость, а не пропуск нот:
    // тогда включить обратно можно в любой момент и ничего не теряется
    MelodyPlayer.prototype.setAccompanimentMuted = function (muted) {
        this.accompanimentMuted = !!muted;
        this.applyAccompanimentGain();
    };

    // Громкость и галочка «звук основной линии»: меняются значения узла,
    // поэтому действуют сразу и во время игры
    MelodyPlayer.prototype.applyMainGain = function () {
        if (!this.melodyBus) return;
        var volume = this.mainVolume === undefined ? 1 : Number(this.mainVolume) || 0;
        this.melodyBus.gain.value = this.mainMuted ? 0 : volume;
    };

    MelodyPlayer.prototype.setMainVolume = function (value) {
        this.mainVolume = Math.max(0, Math.min(1, Number(value) || 0));
        this.applyMainGain();
    };

    MelodyPlayer.prototype.setMainMuted = function (muted) {
        this.mainMuted = !!muted;
        this.applyMainGain();
    };

    MelodyPlayer.prototype.applyTrackGain = function (bus) {
        if (!bus || !bus.gain) return;
        var volume = bus.volume === undefined ? 1 : Number(bus.volume) || 0;
        bus.gain.gain.value = bus.muted ? 0 : volume;
    };

    MelodyPlayer.prototype.setTrackVolume = function (trackKey, value) {
        if (!this.accompanimentBus) return;
        var bus = this.accompanimentBus.tracks[String(trackKey)];
        if (!bus) return;
        bus.volume = Math.max(0, Math.min(1, Number(value) || 0));
        this.applyTrackGain(bus);
    };

    MelodyPlayer.prototype.setTrackMuted = function (trackKey, muted) {
        if (!this.accompanimentBus) return;
        var bus = this.accompanimentBus.tracks[String(trackKey)];
        if (!bus) return;
        bus.muted = !!muted;
        this.applyTrackGain(bus);
    };

    MelodyPlayer.prototype.stop = function () {
        // Кадр подсветки тоже снимаем: иначе он продолжит тикать
        if (this.frame !== null && this.frame !== undefined) {
            if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.frame);
            clearTimeout(this.frame);
            this.frame = null;
        }
        this.timers.forEach(function (id) { clearTimeout(id); });
        this.timers = [];

        this.voices.forEach(function (voice) {
            try { voice.stop(); } catch (e) { /* уже остановлен */ }
            try { voice.disconnect(); } catch (e) { /* уже отключён */ }
        });
        this.voices = [];
        this.stopAudioElement();
        this.accompanimentBus = null;
        this.melodyBus = null;
        this.playing = false;
    };

    function createPlayer() {
        return new MelodyPlayer();
    }

    return {
        noteToFrequency: noteToFrequency,
        transposeNoteName: transposeNoteName,
        dotCount: dotCount,
        beatsFor: beatsFor,
        beatsOf: beatsOf,
        secondsFor: secondsFor,
        totalSeconds: totalSeconds,
        computeRepeatPairs: computeRepeatPairs,
        computeVoltaRanges: computeVoltaRanges,
        performancePlan: performancePlan,
        applyNavigation: applyNavigation,
        diatonicNeighbor: diatonicNeighbor,
        ornamentSegments: ornamentSegments,
        buildPlaybackOrder: buildPlaybackOrder,
        buildSequence: buildSequence,
        audioSupported: audioSupported,
        MelodyPlayer: MelodyPlayer,
        createPlayer: createPlayer
    };
}));