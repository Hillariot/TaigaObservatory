import type { Lang, Page, Pair } from './types';
export type T = (ru: string, en: string) => string;
export const translator = (lang: Lang): T => (ru, en) => lang === 'ru' ? ru : en;
export const pages: Record<Page, Pair> = {
  overview: ['Обзор', 'Overview'], climate: ['Микроклимат', 'Microclimate'], cooling: ['Охлаждение', 'Cooling'],
  engineering: ['Инженерные системы', 'Equipment'], video: ['Видеонаблюдение', 'Cameras'],
  history: ['История измерений', 'Measurement history'], journal: ['Журнал наблюдений', 'Observation journal'],
  admin: ['Администрирование', 'Administration']
};
export const labels: Record<string, Pair> = {
  temperature: ['Температура', 'Temperature'], humidity: ['Влажность', 'Humidity'], flow: ['Расход', 'Flow'],
  state: ['Состояние', 'State'], dew: ['Точка росы', 'Dew point'], lighting: ['Освещение', 'Lighting'],
  fogger: ['Генератор тумана', 'Fog generator'], pump: ['Циркуляционный насос', 'Circulation pump'],
  fans: ['Вентиляторы', 'Fans'], cooling: ['Жидкостный контур', 'Cooling loop'], reservoir: ['Резервуар воды', 'Water reservoir'],
  watering: ['Полив мха', 'Moss watering'], 'water-change': ['Замена воды', 'Water change'],
  fungi: ['Грибы', 'Fungi'], organisms: ['Новые организмы', 'New organisms'], moss: ['Состояние мха', 'Moss condition'],
  maintenance: ['Техобслуживание', 'Maintenance'], admin: ['Администратор', 'Administrator'], observer: ['Наблюдатель', 'Observer'],
  ok: ['В норме', 'Valid'], missing: ['Нет данных', 'No data'], stale: ['Устарело', 'Stale'], error: ['Ошибка датчика', 'Sensor error'],
  range: ['Вне диапазона', 'Out of range'], on: ['Работает', 'Running'], off: ['Выключено', 'Off'],
  'window-air': ['Воздух у окна', 'Air near window'], 'tank-air': ['Воздух в аквариуме', 'Tank air'],
  'coolant-in': ['Вход контура', 'Coolant inlet'], 'coolant-out': ['Выход контура', 'Coolant outlet'],
  'coolant-flow': ['Расход теплоносителя', 'Coolant flow'],
  'sensor-quality': ['Качество показаний', 'Reading quality'], 'poll-failed': ['Ошибка опроса', 'Polling failed'],
  'poll-recovered': ['Опрос восстановлен', 'Polling recovered'], 'station-created': ['Станция создана', 'Station created'],
  'station-updated': ['Настройки станции обновлены', 'Station settings updated'], 'key-rotated': ['Ключ заменён', 'Key rotated'],
  'sensor-saved': ['Датчик сохранён', 'Sensor saved'], 'equipment-saved': ['Оборудование сохранено', 'Equipment saved'],
  'camera-added': ['Камера добавлена', 'Camera added'], 'user-created': ['Пользователь создан', 'User created'], 'user-updated': ['Учётная запись обновлена', 'Account updated'],
  warning: ['Предупреждение', 'Warning'], info: ['Информация', 'Information']
};
export const categories: Record<string, Pair> = { watering: labels.watering, 'water-change': labels['water-change'], lighting: labels.lighting,
  cooling: ['Изменение охлаждения', 'Cooling change'], fungi: labels.fungi, organisms: labels.organisms, moss: labels.moss, maintenance: labels.maintenance };
export const label = (t: T, key: string) => labels[key] ? t(...labels[key]) : key;
export const categoryName = (t: T, key: string) => categories[key] ? t(...categories[key]) : key;
const demoTranslation: Record<string, string> = {
  'Лабораторный аквариум': 'Laboratory paludarium', 'Верхний ярус': 'Upper canopy', 'На уровне мха': 'Moss level',
  'Моховой ярус': 'Moss layer', 'Прибрежная зона': 'Water’s edge', 'Над водой': 'Above water',
  'Под светильниками': 'Under lighting', 'Воздух у окна': 'Air near window', 'У окна': 'By the window',
  'Вход контура': 'Coolant inlet', 'Выход контура': 'Coolant outlet', 'Вход': 'Inlet', 'Выход': 'Outlet',
  'Расход': 'Flow', 'Контур': 'Loop', 'Освещение': 'Lighting', 'Генератор тумана': 'Fog generator',
  'Циркуляционный насос': 'Circulation pump', 'Вентиляторы': 'Fans', 'Жидкостный контур': 'Cooling loop',
  'Резервуар воды': 'Water reservoir', 'Увлажнение сфагнума': 'Sphagnum misting',
  'После увлажнения показания нижнего яруса выросли.': 'Lower layer humidity rose after misting.',
  'Проверка жидкостного контура': 'Cooling loop inspection',
  'Проверена циркуляция теплоносителя и разница температур на входе и выходе.': 'Coolant circulation and inlet-to-outlet temperature difference checked.',
  'Наблюдение за моховым ярусом': 'Moss layer observation',
  'На сфагнуме отмечен прирост новых побегов.': 'New sphagnum shoots were observed.'
};
export const display = (t: T, text: string, demo: boolean) => demo ? t(text,demoTranslation[text] ?? text) : text;
export const fmt = (n: number | null | undefined, lang: Lang, fraction = 1) =>
  n == null ? '—' : new Intl.NumberFormat(lang,{ minimumFractionDigits: fraction, maximumFractionDigits: fraction }).format(n);
export const unit = (t: T, text: string) => ({ 'L/min': t('л/мин','L/min'), W: t('Вт','W'), '°C': t('°C','°C'), bool: '' })[text] ?? text;
export const time = (iso: string | null | undefined, lang: Lang, options?: Intl.DateTimeFormatOptions) => iso ?
  new Intl.DateTimeFormat(lang,options ?? { day:'numeric', month:'short',hour:'2-digit',minute:'2-digit' }).format(new Date(iso)) : '—';
const problems: Record<string, Pair> = {
  '401': ['Проверьте имя пользователя и пароль.', 'Check your username and password.'],
  '403': ['У вашей учётной записи нет доступа к действию.', 'Your account does not have permission for this action.'],
  '404': ['Запрошенные данные не найдены.', 'The requested data could not be found.'],
  '429': ['Слишком много попыток. Повторите через минуту.', 'Too many attempts. Try again in a minute.'],
  conflict: ['Этот идентификатор или назначение уже используется.', 'This identifier or assignment is already in use.'],
  invalidStation: ['Проверьте параметры станции. Для опроса нужен URL с локальным IPv4-адресом.', 'Check the station settings. Polling requires a local IPv4 URL.'],
  invalidSensor: ['Проверьте тип, единицу, диапазон и роль датчика.', 'Check the sensor type, unit, range and role.'],
  invalidUser: ['Проверьте имя пользователя и длину пароля (от 12 символов).', 'Check the username and password length (at least 12 characters).'],
  lastAdmin: ['Должен остаться хотя бы один активный администратор.', 'At least one active administrator must remain.'],
  invalidCamera: ['Проверьте протокол и локальные адреса камеры.', 'Check the camera protocol and local addresses.'],
  invalidPeriod: ['Проверьте даты начала и окончания периода.', 'Check the start and end dates.'],
  historyTooLarge: ['Сократите период или выберите более крупную агрегацию.', 'Shorten the period or select a larger aggregation.'],
  invalidObservation: ['Проверьте поля и размер вложений, не более 8 МБ суммарно.', 'Check the fields and attachment sizes. Total limit is 8 MB.'],
  invalidPhoto: ['Поддерживаются изображения JPEG, PNG и WebP.', 'Supported image formats are JPEG, PNG and WebP.'],
  invalidTimestamp: ['Проверьте дату и время.', 'Check the date and time.']
};
export const message = (t: T, code: string) => problems[code] ? t(...problems[code]) :
  t('Не удалось выполнить запрос. Повторите попытку.', 'The request failed. Please try again.');
