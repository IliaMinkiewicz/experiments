// Расписание участника: порядок листов и задач по сессиям, порядок изображений в блоке,
// расстановка четырёх слов по позициям. Случайность задаётся номером участника,
// поэтому для одного и того же номера расписание всегда одинаковое и его можно восстановить.
// Файл подключается и на странице (window.Design), и в проверках под Node.js.
(function (root) {
  "use strict";

  // Порядок листов по сессиям для групп 1–4 и 5–8: сбалансированный латинский квадрат 4×4.
  const LIST_ORDERS = [[1, 2, 4, 3], [2, 3, 1, 4], [3, 4, 2, 1], [4, 1, 3, 2]];
  // Позиции вариантов: 0 — слева вверху, 1 — справа вверху, 2 — слева внизу, 3 — справа внизу.
  // Все шесть пар позиций для двух правильных ответов обратной задачи.
  const PAIRS = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
  // Те же пары, сгруппированные так, что две пары одной группы вместе занимают все четыре позиции.
  const MATCHINGS = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];

  // Генератор случайных чисел с зерном: строка → число (FNV-1a) → последовательность (Mulberry32).
  function hashString(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  function mulberry32(a) {
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makeRng(seed) {
    return mulberry32(hashString(String(seed)));
  }

  // Перемешанная копия массива (исходный не меняется).
  function shuffle(arr, rand) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // План группы: какой лист в какой сессии и в каком порядке задачи (группы 1–4 начинают с прямой,
  // 5–8 — с обратной; дальше порядок задач чередуется по сессиям).
  function groupPlan(group) {
    const g = Number(group);
    if (!(g >= 1 && g <= 8)) throw new Error("Номер группы должен быть от 1 до 8");
    const lists = LIST_ORDERS[(g - 1) % 4];
    const first = g <= 4 ? "direct" : "reverse";
    const second = first === "direct" ? "reverse" : "direct";
    return lists.map((list, i) => ({
      session: i + 1,
      list: list,
      tasks: i % 2 === 0 ? [first, second] : [second, first],
    }));
  }

  // Четыре слова прямой задачи: правильное — на позицию correctPos, три дистрактора — на остальные в случайном порядке.
  function directOptions(item, correctPos, rand) {
    const opts = new Array(4);
    opts[correctPos] = { word: item.direct.correct, role: "correct" };
    const free = [0, 1, 2, 3].filter((p) => p !== correctPos);
    const ds = shuffle(item.direct.distractors.map((w, i) => ({ word: w, role: "distractor" + (i + 1) })), rand);
    free.forEach((p, i) => { opts[p] = ds[i]; });
    return opts;
  }

  // Четыре слова обратной задачи. slot = {pair, cflip, dflip}: два правильных ответа — на пару позиций pair
  // (cflip = 1 меняет их местами), два дистрактора — на две оставшиеся позиции (dflip = 1 меняет их местами).
  function reverseOptions(item, slot) {
    const opts = new Array(4);
    const [a, b] = slot.cflip ? [slot.pair[1], slot.pair[0]] : slot.pair;
    opts[a] = { word: item.reverse.correct[0], role: "correct1" };
    opts[b] = { word: item.reverse.correct[1], role: "correct2" };
    const free = [0, 1, 2, 3].filter((p) => p !== slot.pair[0] && p !== slot.pair[1]);
    const [c, d] = slot.dflip ? [free[1], free[0]] : free;
    opts[c] = { word: item.reverse.distractors[0], role: "distractor1" };
    opts[d] = { word: item.reverse.distractors[1], role: "distractor2" };
    return opts;
  }

  // Слоты обратной задачи для блока из n проб: каждая из 6 пар позиций встречается n/6 раз; внутри пары
  // в половине случаев правильные ответы (и отдельно дистракторы) меняются местами, поэтому каждое слово
  // каждой роли стоит на каждой из 4 позиций одинаково часто (в блоке из 36 проб — по 9 раз).
  const CFLIP = [0, 1, 0, 1, 0, 1];
  const DFLIP = [0, 0, 1, 1, 1, 0];
  function reverseSlots(n) {
    return Array.from({ length: n }, (_, i) => {
      const k = Math.floor(i / 6) % 6;
      return { pair: PAIRS[i % 6], cflip: CFLIP[k], dflip: DFLIP[k] };
    });
  }

  // Псевдослучайный порядок изображений: подряд не больше MAX_RUN изображений одного пола актёра
  // и не больше MAX_RUN одного ракурса. Сначала строится случайная последовательность ячеек
  // «пол × ракурс» (поиск с возвратом: если продолжить нельзя, шаг назад), затем в неё
  // в случайном порядке раскладываются изображения каждой ячейки.
  const MAX_RUN = 2;
  function constrainedOrder(ids, stimuli, rand) {
    const cells = {};
    shuffle(ids, rand).forEach((id) => {
      const key = stimuli[id].sex + "|" + stimuli[id].angle;
      (cells[key] = cells[key] || []).push(id);
    });
    const keys = Object.keys(cells);
    const left = keys.map((k) => cells[k].length);
    const sex = (i) => stimuli[cells[keys[i]][0]].sex;
    const angle = (i) => stimuli[cells[keys[i]][0]].angle;
    const seq = [];
    const deadEnds = new Set(); // уже проверенные тупиковые состояния
    const fits = (i) => {
      const last = seq.slice(-MAX_RUN);
      if (last.length < MAX_RUN) return true;
      return !last.every((j) => sex(j) === sex(i)) && !last.every((j) => angle(j) === angle(i));
    };
    const place = () => {
      if (seq.length === ids.length) return true;
      const state = left.join(",") + "|" + seq.slice(-MAX_RUN).join(",");
      if (deadEnds.has(state)) return false;
      // Кандидаты в случайном порядке с весом, равным числу оставшихся изображений ячейки
      // (как при вытягивании без возвращения), иначе малые ячейки сдвигались бы к началу блока.
      const candidates = keys.map((_, i) => i).filter((i) => left[i] && fits(i))
        .map((i) => [Math.pow(rand(), 1 / left[i]), i])
        .sort((a, b) => b[0] - a[0])
        .map((pair) => pair[1]);
      for (const i of candidates) {
        left[i]--;
        seq.push(i);
        if (place()) return true;
        left[i]++;
        seq.pop();
      }
      deadEnds.add(state);
      return false;
    };
    if (!place()) throw new Error("Не удалось составить порядок изображений с ограничениями");
    return seq.map((i) => cells[keys[i]].shift());
  }

  // Основной блок: псевдослучайный порядок изображений (см. выше); в прямой задаче правильный ответ
  // стоит на каждой из 4 позиций одинаково часто, в обратной два правильных ответа занимают
  // каждую из 6 пар позиций одинаково часто.
  function blockTrials(ids, stimuli, task, seed) {
    const rand = makeRng(seed);
    const order = constrainedOrder(ids, stimuli, rand);
    const n = order.length;
    const slots = task === "direct"
      ? shuffle(Array.from({ length: n }, (_, i) => i % 4), rand)
      : shuffle(reverseSlots(n), rand);
    return order.map((id, i) => ({
      stim: id,
      image: stimuli[id].image,
      options: task === "direct"
        ? directOptions(stimuli[id], slots[i], rand)
        : reverseOptions(stimuli[id], slots[i]),
    }));
  }

  // Тренировка: элемент — {stim: "S12"} (изображение из базы) или {image, sex, angle, direct, reverse} со своими словами.
  // Пробы идут в порядке списка. Позиции уравнены, как в основных блоках: в прямой задаче правильный ответ
  // стоит на каждой позиции одинаково часто, в обратной при чётном числе проб каждая позиция
  // занята правильным ответом одинаково часто (пары берутся по две из одной группы MATCHINGS).
  function practiceTrials(items, stimuli, task, seed) {
    const rand = makeRng(seed);
    const list = items || [];
    const ms = task === "direct" ? null : shuffle(MATCHINGS, rand);
    const slots = shuffle(list.map((_, i) => (ms ? ms[Math.floor(i / 2) % 3][i % 2] : i % 4)), rand);
    if (ms) { // обратная задача: подобрать перестановки так, чтобы каждое слово каждой роли побывало на разных позициях
      const n = slots.length;
      const valid = [];
      for (let mask = 0; mask < 1 << (2 * n); mask++) {
        const ss = slots.map((pair, k) => ({ pair: pair, cflip: (mask >> (2 * k)) & 1, dflip: (mask >> (2 * k + 1)) & 1 }));
        const spread = ["correct1", "correct2", "distractor1", "distractor2"].every((role) => {
          const seen = ss.map((s) => reverseOptions({ reverse: { correct: ["c1", "c2"], distractors: ["d1", "d2"] } }, s).findIndex((o) => o.role === role));
          return new Set(seen).size === Math.min(n, 4);
        });
        if (spread) valid.push(ss);
      }
      const chosen = valid.length ? valid[Math.floor(rand() * valid.length)] : slots.map((pair) => ({ pair: pair, cflip: 0, dflip: 0 }));
      chosen.forEach((s, k) => { slots[k] = s; });
    }
    return list.map((it, k) => {
      const item = it.stim ? stimuli[it.stim] : it;
      if (!item || !item[task]) throw new Error("Тренировочная проба " + (k + 1) + ": нет вариантов для задачи " + task);
      return {
        stim: it.stim || it.id || "practice" + (k + 1),
        image: item.image,
        sex: item.sex,
        angle: item.angle,
        options: task === "direct" ? directOptions(item, slots[k], rand) : reverseOptions(item, slots[k]),
      };
    });
  }

  // Полное расписание участника: 4 сессии × 2 блока; тренировка — только в сессии 1.
  function buildSchedule(pid, group, stimuli, lists, practice) {
    return groupPlan(group).map((s) => ({
      session: s.session,
      list: s.list,
      blocks: s.tasks.map((task, b) => ({
        block: b + 1,
        task: task,
        practice: s.session === 1 ? practiceTrials((practice || {})[task], stimuli, task, pid + "|practice|" + task) : [],
        trials: blockTrials(lists[String(s.list)], stimuli, task, pid + "|" + group + "|s" + s.session + "|" + task),
      })),
    }));
  }

  const api = { LIST_ORDERS, PAIRS, groupPlan, blockTrials, practiceTrials, buildSchedule, makeRng, shuffle };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Design = api;
})(typeof window !== "undefined" ? window : this);
