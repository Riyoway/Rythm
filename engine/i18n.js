/** English is the default for the existing command catalog. */
const en = require('../locales/en.json');
const errors = require('../locales/playback-errors.json');

function getLocale() {
  return en;
}

function musicError(locale, key) {
  const aliases = { 'zh-CN': 'zh-Hans', 'zh-TW': 'zh-Hant' };
  return (errors[aliases[locale] || locale] || errors.en)[key];
}

module.exports = { getLocale, musicError };
