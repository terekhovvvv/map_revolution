/**
 * Встроенная библиотека условных знаков (правка №8).
 * Файлы лежат в app/symbols/znaki_2/ и входят в репозиторий —
 * знаки доступны всегда, без загрузки папки пользователем.
 * key — стабильный идентификатор (на него ссылаются знаки на карте,
 * поэтому ключи НЕ переименовывать), name — подпись в палитре,
 * src — путь к PNG относительно index.html.
 */
const BUILTIN_SYMBOLS = [
  { key: 'b_znak_011_str5',  name: 'Знак 011 (стр. 5)',  src: 'symbols/znaki_2/znak_011_str5.png' },
  { key: 'b_znak_011_str5_blue', name: 'Знак 011 (стр. 5), синий', src: 'symbols/znaki_2/znak_011_str5_blue.png' },
  { key: 'b_znak_014_str5',  name: 'Знак 014 (стр. 5)',  src: 'symbols/znaki_2/znak_014_str5.png' },
  { key: 'b_znak_120_str9',  name: 'Знак 120 (стр. 9)',  src: 'symbols/znaki_2/znak_120_str9.png' },
  { key: 'b_znak_120_str9_blue', name: 'Знак 120 (стр. 9), синий', src: 'symbols/znaki_2/znak_120_str9_blue.png' },
  { key: 'b_znak_121_str9',  name: 'Знак 121 (стр. 9)',  src: 'symbols/znaki_2/znak_121_str9.png' },
  { key: 'b_znak_121_str9_blue', name: 'Знак 121 (стр. 9), синий', src: 'symbols/znaki_2/znak_121_str9_blue.png' },
  { key: 'b_znak_153_str10', name: 'Знак 153 (стр. 10)', src: 'symbols/znaki_2/znak_153_str10.png' },
  { key: 'b_znak_153_str10_blue', name: 'Знак 153 (стр. 10), синий', src: 'symbols/znaki_2/znak_153_str10_blue.png' },
  { key: 'b_znak_154_str10', name: 'Знак 154 (стр. 10)', src: 'symbols/znaki_2/znak_154_str10.png' },
  { key: 'b_znak_154_str10_blue', name: 'Знак 154 (стр. 10), синий', src: 'symbols/znaki_2/znak_154_str10_blue.png' },
  { key: 'b_znak_186_str12', name: 'Знак 186 (стр. 12)', src: 'symbols/znaki_2/znak_186_str12.png' },
  { key: 'b_znak_186_str12_blue', name: 'Знак 186 (стр. 12), синий', src: 'symbols/znaki_2/znak_186_str12_blue.png' },
  { key: 'b_znak_187_str12', name: 'Знак 187 (стр. 12)', src: 'symbols/znaki_2/znak_187_str12.png' },
  { key: 'b_znak_187_str12_blue', name: 'Знак 187 (стр. 12), синий', src: 'symbols/znaki_2/znak_187_str12_blue.png' },
  { key: 'b_knp_msb',        name: 'КНП МСБ',            src: 'symbols/znaki_2/кнп_мсб.png' },
  { key: 'b_knp_msb_blue',   name: 'КНП МСБ, синий',     src: 'symbols/znaki_2/кнп_мсб_blue.png' },
  { key: 'b_knp_msbr',       name: 'КНП МСБр',           src: 'symbols/znaki_2/кнп_мсбр.png' },
  { key: 'b_knp_msbr_blue',  name: 'КНП МСБр, синий',    src: 'symbols/znaki_2/кнп_мсбр_blue.png' },
  { key: 'b_knp_msd',        name: 'КНП МСД',            src: 'symbols/znaki_2/кнп_мсд.png' },
  { key: 'b_knp_msd_blue',   name: 'КНП МСД, синий',     src: 'symbols/znaki_2/кнп_мсд_blue.png' }
];
