/* FableCut UI strings — the interface language pack.
   Zero dependencies, plain script (global `FableCutI18n`), like every other
   shared module. English is the key set; Russian overrides only the keys the
   UI framework translates so far (top bar, language setting, media bin,
   side tabs). Untranslated keys fall back to English — by design, so a
   partial pack never renders a blank button.

     STRINGS = { en: {...}, ru: {...} }   // ru holds only overrides
     t(key)              → active language, English fallback
     LANGS = ["en","ru"]
     detectLang()        → "ru" when the browser speaks Russian, else "en"
     currentLang() / setLang(code) — persisted by the caller (localStorage)

   Adding a language: add its overrides under STRINGS and its code to LANGS. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FableCutI18n = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const LANGS = ["en", "ru"];

  const en = {
    "app.title": "FableCut - Video Editor",
    "top.projects": "Projects",
    "top.projects.title": "Projects (Ctrl/Cmd+O): open, create, duplicate, archive",
    "top.ws.edit": "Edit",
    "top.ws.edit.title": "Edit workspace: media bin, inspector, mixer",
    "top.ws.color": "Color",
    "top.ws.color.title": "Color workspace: scopes, wheels and the grade of the selected clip",
    "top.layout": "⊡ Layout",
    "top.layout.title": "Restore default layout",
    "top.search.title": "Search actions, panels, settings, media and shortcuts (Ctrl/Cmd+K)",
    "top.search.aria": "Search",
    "top.settings.title": "Settings",
    "top.settings.aria": "Settings",
    "top.help.title": "Keyboard shortcuts",
    "top.export": "⬇ Export",

    "settings.title": "Settings",
    "settings.intro": "Preferences are stored in this browser only.",
    "settings.selection.h": "Selection",
    "settings.link.label": "Link timeline and Project bin selection",
    "settings.link.hint": "Selecting a timeline clip highlights its media in Project, and the reverse. Off by default.",
    "settings.export.h": "Export",
    "settings.ask.label": "Ask before exporting",
    "settings.ask.hint": "Export opens a dialog to name the file and check the settings before it renders. Off: Export renders straight away with the last settings. On by default.",
    "settings.lang.h": "Language",
    "settings.lang.label": "Interface language",
    "settings.lang.hint": "Top bar, settings and the media bin so far — the rest of the editor stays in English until it is translated. Applied instantly.",
    "settings.close": "Close",

    "bin.add.title": "Add a title card at the playhead",
    "bin.add.title.label": "+ Title",
    "bin.add.adjust": "+ Adjust",
    "bin.add.adjust.title": "Add an adjustment layer (grades everything below it)",
    "bin.add.import": "+ Import",
    "bin.add.import.title": "Import media files",
    "bin.add.url": "+ URL",
    "bin.add.url.title": "Download media from an HTTPS URL into the project",
    "bin.tab.project": "Project",
    "bin.tab.project.title": "Media used by this project — right-click for New folder",
    "bin.tab.audio": "Audio",
    "bin.tab.audio.title": "Music and sound effects",
    "bin.tab.graphics": "Graphics",
    "bin.tab.graphics.title": "Overlay art, vector animations, shapes and templates",
    "bin.tab.music": "Music",
    "bin.tab.music.title": "Find openly licensed music (Openverse), each track with its licence",
    "bin.tab.sfx": "SFX",
    "bin.tab.sfx.title": "Sound effects: search online (Freesound, each with its licence) and your library/sfx files",
    "bin.tab.elements": "Elements",
    "bin.tab.elements.title": "Overlay art from library/elements",
    "bin.tab.svg": "SVG",
    "bin.tab.svg.title": "Vector animations from library/svg",
    "bin.tab.shapes": "Shapes",
    "bin.tab.shapes.title": "Shape layers and null objects",
    "bin.tab.templates": "Templates",
    "bin.tab.templates.title": "Lower thirds, logo animations and social layouts — with fields you edit in the Inspector",
    "bin.search.ph": "Search name, #tag, codec, 4k…",
    "bin.search.aria": "Search the Project bin",
    "bin.empty.hint": "Double-click to open in Source, or drag onto the timeline.",
    "bin.empty.drop": "Drop video, audio or images here<br>or click <b>+ Import</b> / <b>+ URL</b>",

    "side.inspector": "Inspector",
    "side.inspector.title": "Selected clip: transform, effects & audio",
    "side.mixer": "Mixer",
    "side.mixer.title": "Track and master faders, pan, mute / solo, meters",
    "side.color": "Color",
    "side.color.title": "Grade the selected clip: wheels, exposure, white balance, tone",
    "side.transcript": "Transcript",
    "side.transcript.title": "The words spoken on the timeline: transcribe, find, and cut by text",
    "side.ai": "AI Chat",
    "side.ai.title": "Ask an AI agent to edit: the request waits in a queue until an agent picks it up",
    "inspector.empty": "Select a clip to edit its<br>transform, effects & audio.",

    "preview.playback.error": "A media clip could not play. Check the connection and file format; details are in the browser console.",
    "ai.title": "AI Chat",
    "ai.lede": "Describe the edit in words. The built-in AI (or a connected MCP agent) performs it and the UI reloads live.",
    "ai.runner.on": "Built-in AI: on",
    "ai.runner.off": "Built-in AI: off (set OPENAI_BASE_URL / OPENAI_API_KEY for the server) — external MCP agents can still take requests.",
    "ai.placeholder": "e.g. cut the silences, add subtitles, make a 9:16 version…",
    "ai.send": "Send",
    "ai.you": "You",
    "ai.thinking": "Thinking…",
    "ai.tool.errors": "Tool errors during this request · details",
    "ai.input.aria": "Message to the agent",
    "ai.cancel": "Cancel",
    "ai.waiting": "Waiting for an agent…",
    "ai.queue.label": "Agent queue",
    "ai.queue.hint": "Pending requests an agent can pick up. Cancel removes one before it is claimed.",
    "ai.empty": "No pending requests.",
    "ai.claimed": "claimed by",
    "ai.done": "done",
    "ai.failed": "failed",
    "ai.quick": "Quick actions",
    "ai.quick.silence": "✂ Find silences",
    "ai.quick.silence.title": "Find pauses in the selected clip (Inspector → Silence)",
    "ai.quick.captions": "💬 Open captions",
    "ai.quick.captions.title": "Open the Transcript tab for transcription and captions",
    "ai.quick.vertical": "📱 Vertical 9:16",
    "ai.quick.vertical.title": "New 9:16 sequence reframed to follow the subject",
    "ai.quick.split": "🔪 Split at playhead",
    "ai.quick.split.title": "Split at playhead (S)",
    "ai.quick.export": "⬇ Export",
    "ai.quick.export.title": "Open the export dialog",
    "ai.note.silence": "Finding silences on the selection — watch the Inspector → Silence section.",
    "ai.note.captions": "Adding captions from the transcript into the Transcript tab.",
    "ai.note.vertical": "Creating a vertical copy of this sequence…",
    "ai.note.split": "Split at the playhead.",
    "ai.note.export": "Opening Export…",
    "ai.toast.sent": "Sent — an agent picks it up from the queue",
    "ai.toast.empty": "Type what the agent should do first",
    "ai.toast.offline": "No server connection — the request was not sent",
    "ai.project.changed": "The open project changed. Reloading its chat; your message was not sent.",
    "ai.project.busy": "The AI is still working. Wait for its response before switching projects.",
  };

  /* Russian overrides only — everything else falls back to English. */
  const ru = {
    "app.title": "FableCut — Видеоредактор",
    "top.projects": "Проекты",
    "top.projects.title": "Проекты (Ctrl/Cmd+O): открыть, создать, дублировать, архивировать",
    "top.ws.edit": "Монтаж",
    "top.ws.edit.title": "Рабочее место монтажа: медиатека, инспектор, микшер",
    "top.ws.color": "Цвет",
    "top.ws.color.title": "Рабочее место цвета: скопы, круги и грейдинг выбранного клипа",
    "top.layout": "⊡ Раскладка",
    "top.layout.title": "Восстановить раскладку по умолчанию",
    "top.search.title": "Поиск действий, панелей, настроек, медиа и горячих клавиш (Ctrl/Cmd+K)",
    "top.search.aria": "Поиск",
    "top.settings.title": "Настройки",
    "top.settings.aria": "Настройки",
    "top.help.title": "Горячие клавиши",
    "top.export": "⬇ Экспорт",

    "settings.title": "Настройки",
    "settings.intro": "Настройки хранятся только в этом браузере.",
    "settings.selection.h": "Выделение",
    "settings.link.label": "Связать выделение таймлайна и бина «Проект»",
    "settings.link.hint": "Выбор клипа на таймлайне подсвечивает его файл в «Проекте», и наоборот. По умолчанию выключено.",
    "settings.export.h": "Экспорт",
    "settings.ask.label": "Спрашивать перед экспортом",
    "settings.ask.hint": "Экспорт открывает диалог с именем файла и проверкой настроек. Если выключено — экспорт стартует сразу с последними настройками. По умолчанию включено.",
    "settings.lang.h": "Язык",
    "settings.lang.label": "Язык интерфейса",
    "settings.lang.hint": "Пока переведены верхняя панель, настройки и медиатека — остальное остаётся на английском до перевода. Применяется сразу.",
    "settings.close": "Закрыть",

    "bin.add.title.label": "+ Текст",
    "bin.add.title": "Добавить титр на позицию курсора",
    "bin.add.adjust": "+ Слой",
    "bin.add.adjust.title": "Добавить корректирующий слой (грейдит всё ниже)",
    "bin.add.import": "+ Импорт",
    "bin.add.import.title": "Импортировать медиафайлы",
    "bin.add.url": "+ URL",
    "bin.add.url.title": "Скачать медиа по HTTPS-ссылке в проект",
    "bin.tab.project": "Проект",
    "bin.tab.project.title": "Медиа, используемые в проекте — правый клик для новой папки",
    "bin.tab.audio": "Аудио",
    "bin.tab.audio.title": "Музыка и звуковые эффекты",
    "bin.tab.graphics": "Графика",
    "bin.tab.graphics.title": "Оверлеи, векторные анимации, фигуры и шаблоны",
    "bin.tab.music": "Музыка",
    "bin.tab.music.title": "Музыка со свободными лицензиями (Openverse), у каждого трека указана лицензия",
    "bin.tab.sfx": "Эффекты",
    "bin.tab.sfx.title": "Звуковые эффекты: поиск онлайн (Freesound, у каждого указана лицензия) и файлы library/sfx",
    "bin.tab.elements": "Элементы",
    "bin.tab.elements.title": "Оверлеи из library/elements",
    "bin.tab.svg": "SVG",
    "bin.tab.svg.title": "Векторные анимации из library/svg",
    "bin.tab.shapes": "Фигуры",
    "bin.tab.shapes.title": "Слои фигур и нуль-объекты",
    "bin.tab.templates": "Шаблоны",
    "bin.tab.templates.title": "Нижние титры, лого-анимации и вертикальные раскладки — с полями для инспектора",
    "bin.search.ph": "Поиск: имя, #тег, кодек, 4k…",
    "bin.search.aria": "Поиск по бину «Проект»",
    "bin.empty.hint": "Двойной клик — открыть в Source, или перетащите на таймлайн.",
    "bin.empty.drop": "Перетащите видео, аудио или картинки сюда<br>или нажмите <b>+ Импорт</b> / <b>+ URL</b>",

    "side.inspector": "Инспектор",
    "side.inspector.title": "Выбранный клип: трансформ, эффекты и аудио",
    "side.mixer": "Микшер",
    "side.mixer.title": "Фейдеры треков и мастера, панорама, мьют/соло, метры",
    "side.color": "Цвет",
    "side.color.title": "Грейдинг выбранного клипа: круги, экспозиция, баланс белого, тон",
    "side.transcript": "Текст",
    "side.transcript.title": "Речь на таймлайне: транскрибировать, искать и резать по тексту",
    "side.ai": "ИИ-чат",
    "side.ai.title": "Попросить ИИ-агента смонтировать: запрос ждёт в очереди, пока агент его не заберёт",
    "inspector.empty": "Выберите клип, чтобы править<br>трансформ, эффекты и аудио.",

    "preview.playback.error": "Не удалось воспроизвести медиа. Проверьте сеть и формат файла; подробности — в консоли браузера.",
    "ai.title": "ИИ-чат",
    "ai.lede": "Опишите монтаж словами. Встроенный ИИ (или подключённый MCP-агент) выполнит его — интерфейс обновится вживую.",
    "ai.runner.on": "Встроенный ИИ: вкл",
    "ai.runner.off": "Встроенный ИИ: выкл (задайте серверу OPENAI_BASE_URL / OPENAI_API_KEY) — внешние MCP-агенты всё равно могут брать запросы.",
    "ai.placeholder": "напр. вырежи тишину, добавь субтитры, сделай вертикаль 9:16…",
    "ai.send": "Отправить",
    "ai.you": "Вы",
    "ai.thinking": "Думаю…",
    "ai.tool.errors": "Ошибки инструментов в этом запросе · подробнее",
    "ai.input.aria": "Сообщение агенту",
    "ai.cancel": "Отмена",
    "ai.waiting": "Жду агента…",
    "ai.queue.label": "Очередь агента",
    "ai.queue.hint": "Запросы, которые агент может забрать. Отмена убирает запрос, пока его не взяли.",
    "ai.empty": "Нет ожидающих запросов.",
    "ai.claimed": "взят:",
    "ai.done": "готово",
    "ai.failed": "ошибка",
    "ai.quick": "Быстрые действия",
    "ai.quick.silence": "✂ Найти тишину",
    "ai.quick.silence.title": "Найти паузы на выбранном клипе (Инспектор → Тишина)",
    "ai.quick.captions": "💬 Открыть субтитры",
    "ai.quick.captions.title": "Открыть вкладку «Текст» для транскрибации и субтитров",
    "ai.quick.vertical": "📱 Вертикаль 9:16",
    "ai.quick.vertical.title": "Новая последовательность 9:16 с рефреймом за объектом",
    "ai.quick.split": "🔪 Разрезать на курсоре",
    "ai.quick.split.title": "Разрезать на курсоре (S)",
    "ai.quick.export": "⬇ Экспорт",
    "ai.quick.export.title": "Открыть диалог экспорта",
    "ai.note.silence": "Ищу тишину на выделении — смотрите раздел Инспектор → Тишина.",
    "ai.note.captions": "Добавляю субтитры из транскрипта во вкладке «Текст».",
    "ai.note.vertical": "Создаю вертикальную копию последовательности…",
    "ai.note.split": "Разрезано на курсоре.",
    "ai.note.export": "Открываю экспорт…",
    "ai.toast.sent": "Отправлено — агент заберёт запрос из очереди",
    "ai.toast.empty": "Сначала напишите, что должен сделать агент",
    "ai.toast.offline": "Нет связи с сервером — запрос не отправлен",
    "ai.project.changed": "Открыт другой проект. Обновляю чат; сообщение не отправлено",
    "ai.project.busy": "ИИ ещё работает. Дождитесь ответа перед переключением проекта",
  };

  const STRINGS = { en, ru };

  let lang = "en";
  const t = (key) => (STRINGS[lang] && STRINGS[lang][key]) ?? en[key] ?? key;
  const currentLang = () => lang;
  function setLang(code) {
    lang = STRINGS[code] ? code : "en";
    try { document.documentElement.lang = lang; } catch { }
    return lang;
  }
  function detectLang() {
    try {
      const nav = (navigator.languages && navigator.languages[0]) || navigator.language || "en";
      if (/^ru\b/i.test(nav)) return "ru";
    } catch { }
    return "en";
  }

  return { LANGS, STRINGS, t, currentLang, setLang, detectLang };
});
