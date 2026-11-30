import { buildBrandVoiceSystemPrompt } from "../ai/brand-voice.js";
import { generateReply } from "../ai/gemini.js";
import { buildDraftPreviewScreen, normalizeTelegramPostHtml } from "./content.js";
import { checkRateLimit } from "../security/access.js";
import {
  clearActiveFlow,
  getSystemState,
  navigateTo,
  recordEvent,
  saveDraft
} from "../state/store.js";
import { answerCallbackQuery, editMessageText, sendChatAction } from "../telegram/api.js";
import { btn, inlineKeyboard, navRow } from "../ui/keyboards.js";
import { esc, renderCard, renderHeader, renderKeyValues } from "../ui/theme.js";
import { generateShortId } from "../utils/format.js";

/**
 * Complete 30-day Content & Growth Calendar for @cxrnermusic.
 * Every day contains: formatKey, formatTitle, theme, goal, audience, readyText, cta, expectedResult.
 * Nothing is published automatically — every post goes through owner draft preview & confirmation.
 */
export const THIRTY_DAY_PLAN = [
  {
    day: 1,
    formatKey: "news",
    formatTitle: "Новости CXRNER MUSIC",
    theme: "Перезапуск канала и обновлённой экосистемы лейбла",
    goal: "Вернуть внимание ядра и перекрыть старые посты о паузе",
    audience: "Действующие подписчики, резиденты и новые гости канала",
    readyText: "<b>⚡ CXRNER MUSIC — НОВЫЙ ЭТАП</b>\n\nМы пересобрали внутреннюю платформу лейбла: личный кабинет артиста, собственные смарт-ссылки <b>CXRNER LINK</b> и обновлённый контур мировой дистрибуции.\n\nВозвращаем плотный музыкальный ритм в канал: пятничные дропы, баттлы и открытый набор сильных треков на условиях <b>70/30</b>.\n\n📥 Подать релиз: @moder_cxrner_bot",
    cta: "Напиши в комментариях, над каким треком работаешь сейчас",
    expectedResult: "180–250 просмотров, обновление восприятия канала у новичков"
  },
  {
    day: 2,
    formatKey: "announce",
    formatTitle: "Объявления (Закреп-навигатор)",
    theme: "Единый пост-навигатор условий лейбла 70/30",
    goal: "Конверсия новых посетителей канала в заявки на отгрузку",
    audience: "Независимые музыканты и битмейкеры, впервые зашедшие в канал",
    readyText: "<b>🟣 CXRNER MUSIC — КАК ВЫПУСТИТЬ РЕЛИЗ С НАМИ</b>\n\n• <b>Роялти 70/30</b> в пользу артиста и прозрачные выплаты.\n• <b>150+ площадок:</b> Яндекс Музыка, VK, Spotify, Apple Music, TikTok, Content ID.\n• <b>Модерация 24–72 ч</b> и питчинг редакторам при подаче за 3–4 недели.\n• <b>CXRNER LINK:</b> бесплатные мультиссылки с аналитикой.\n\n📥 Отправить демо / релиз: @moder_cxrner_bot\n🌐 Платформа: <a href=\"https://cxrnermusic.vercel.app/\">cxrnermusic.vercel.app</a>",
    cta: "Закрепить сообщение в шапке канала + переход в @moder_cxrner_bot",
    expectedResult: "Постоянная точка входа для всех новых артистов (+20–30% к заявкам)"
  },
  {
    day: 3,
    formatKey: "edu",
    formatTitle: "Образовательная публикация",
    theme: "Почему трек не попадает в редакционные плейлисты Яндекс и VK",
    goal: "Виральные сохранения и пересылки среди продюсеров",
    audience: "Начинающие и средние независимые артисты",
    readyText: "<b>🧠 4 ПРИЧИНЫ, ПОЧЕМУ РЕДАКТОРЫ ПРОПУСКАЮТ ТВОЙ РЕЛИЗ</b>\n\n1. <b>Отгрузка за 3 дня до пятницы.</b> Питчинг закрывается минимум за 2–3 недели.\n2. <b>Пустой питч-текст.</b> Фраза «крутой фонк-трек» не работает — нужны жанр, референсы, история и цифры прошлых работ.\n3. <b>Пережатый мастер или мутная обложка.</b>\n4. <b>Нулевой пресейв-импульс в первые часы.</b>\n\nНа CXRNER MUSIC мы проверяем эти пункты ещё на этапе модерации и помогаем упаковать релиз под редакторов.",
    cta: "Сохрани пост себе и перешли коллеге по студии",
    expectedResult: "15+ сохранений/пересылок, рост экспертного доверия к лейблу"
  },
  {
    day: 4,
    formatKey: "poll_post",
    formatTitle: "Опрос аудитории",
    theme: "Какой жанр сейчас доминирует в ваших наушниках и DAW?",
    goal: "Разогрев комментариев и реакций перед пятничным дропом",
    audience: "Вся аудитория канала",
    readyText: "<b>📊 ПЕРЕКЛИЧКА СЦЕНЫ CXRNER</b>\n\nСобираем жанровую карту комьюнити на этот месяц: Phonk / Hardtekk / Dark Electronic / Memphis / Trap.\n\nГолосуй в опросе ниже и кидай в комменты название своего любимого поджанра 👇",
    cta: "Голосование в опросе + комментарий",
    expectedResult: "35–50 голосов, рост ER канала"
  },
  {
    day: 5,
    formatKey: "friday_drop",
    formatTitle: "Пятничный дроп",
    theme: "Кураторская подборка свежих релизов недели #1",
    goal: "Переходы на стриминги + репосты от артистов дропа",
    audience: "Слушатели и фан-базы резидентов",
    readyText: "<b>❤️‍🔥 ПЯТНИЧНЫЙ ДРОП — CXRNER MUSIC</b>\n\nСвежие работы наших артистов уже на всех площадках:\n\n• <b>Артист 1 — Трек 1</b> — холодный ночной драйв и плотный басовый грув.\n• <b>Артист 2 — Трек 2</b> — жёсткая рейв-энергетика с первой секунды.\n\nСлушай подборку и пиши, чей релиз забираешь в плейлист 👇",
    cta: "Клик по смарт-ссылкам + выбор лучшего трека в комментариях",
    expectedResult: "300–450 просмотров за счёт репостов резидентов"
  },
  {
    day: 6,
    formatKey: "artist_intro",
    formatTitle: "Презентация артиста",
    theme: "Профайл топового резидента (Neimeks / UNXPLXYA)",
    goal: "Показать силу ростера CXRNER MUSIC новым музыкантам",
    audience: "Потенциальные артисты лейбла и слушатели",
    readyText: "<b>🎤 РЕЗИДЕНТ CXRNER MUSIC: NEIMEKS</b>\n\nБолее 312 000 слушателей в месяц на Яндекс Музыке и узнаваемый меланхоличный электроник-фонк саунд.\n\nТоп-работы для первого знакомства: <i>The Sadness of Reality</i>, <i>Paranoia Is Everywhere</i>.\n\n🔗 <a href=\"https://cxrnermusic.vercel.app/\">Карточка артиста на платформе</a>",
    cta: "Поддержать резидента реакцией и послушать релиз",
    expectedResult: "Социальное доказательство масштаба лейбла (300k+ слушателей)"
  },
  {
    day: 7,
    formatKey: "artist_invite",
    formatTitle: "Приглашение новых артистов",
    theme: "Открытый A&R-набор треков на следующий месяц",
    goal: "Прямая генерация заявок в @moder_cxrner_bot",
    audience: "Независимые продюсеры и вокалисты",
    readyText: "<b>🤝 ОТКРЫТЫЙ A&amp;R-ПРИЁМ РЕЛИЗОВ В CXRNER MUSIC</b>\n\nИщем сильные авторские треки на ближайшие пятничные дропы.\n\n• Все актуальные электронные и урбан-жанры.\n• Честный сплит <b>70% артисту / 30% лейблу</b>.\n• Отгрузка на 150+ площадок и бесплатный <b>CXRNER LINK</b>.\n\nОтправляй готовый релиз через @moder_cxrner_bot — команда ответит в течение 24–72 часов.",
    cta: "Отправить трек в @moder_cxrner_bot",
    expectedResult: "3–7 новых заявок на модерацию"
  },
  {
    day: 8,
    formatKey: "news",
    formatTitle: "Новости CXRNER MUSIC",
    theme: "Как работает CXRNER LINK: живой разбор фич для артиста",
    goal: "Регистрации в кабинете на сайте cxrnermusic.vercel.app",
    audience: "Артисты, использующие сторонние платные смарт-ссылки",
    readyText: "<b>🔗 ЗАЧЕМ ПЛАТИТЬ ЗА МУЛЬТИССЫЛКИ, ЕСЛИ ЕСТЬ CXRNER LINK?</b>\n\nВнутри экосистемы CXRNER MUSIC каждый артист собирает фирменную страницу релиза за минуту:\n\n• Автопоиск площадок по UPC.\n• 4 визуальных шаблона (Cyber, Cinematic, Minimal, Brutal).\n• Честная аналитика кликов по стримингам и пресейвы.\n\nПопробуй в личном кабинете: <a href=\"https://cxrnermusic.vercel.app/\">cxrnermusic.vercel.app</a>",
    cta: "Создать смарт-ссылку в личном кабинете",
    expectedResult: "Рост регистраций на сайте и переходов по продукту"
  },
  {
    day: 9,
    formatKey: "demo_battle",
    formatTitle: "DEMO BATTLE",
    theme: "Старт приёма треков на ежемесячный CXRNER DEMO BATTLE",
    goal: "Взрывной охват и приток новых музыкантов",
    audience: "Продюсеры с неизданными демками",
    readyText: "<b>🎧 CXRNER DEMO BATTLE — ОТКРЫВАЕМ НАБОР ТРЕКОВ</b>\n\nТвой анрелиз заслуживает громкого выхода. Отбираем 8 сильнейших демок для открытого голосования в канале!\n\n🏆 <b>Главный приз:</b> приоритетный релиз на CXRNER MUSIC + обложка + усиленный промо-питчинг.\n\nКидай ссылку на демо в комментарии или через @moder_cxrner_bot с пометкой <code>DEMO BATTLE</code> до четверга!",
    cta: "Отправить демо на отбор баттла",
    expectedResult: "350–500+ просмотров, 10–20 новых демок от свежих авторов"
  },
  {
    day: 10,
    formatKey: "case_review",
    formatTitle: "Отзывы и кейсы",
    theme: "Реальные отзывы резидентов о скорости модерации и поддержке",
    goal: "Снятие возражений у артистов, меняющих дистрибьютора",
    audience: "Музыканты, недовольные долгими ответами агрегаторов",
    readyText: "<b>💼 ПОЧЕМУ АРТИСТЫ ОСТАЮТСЯ С CXRNER MUSIC</b>\n\n<blockquote>«Модерация проходит очень быстро, а главное — тебя всегда держат в курсе» — FOXMxHNAxm</blockquote>\n<blockquote>«Терпеливые менеджеры, всё загружают своевременно» — Cerrera D'Ark</blockquote>\n\nМы не прячемся за тикетами на 2 недели: каждый релиз ведёт живая команда.\n\n📥 Проверить на своём следующем сингле: @moder_cxrner_bot",
    cta: "Подать тестовый сингл через @moder_cxrner_bot",
    expectedResult: "Укрепление репутации и конверсия сомневающихся артистов"
  },
  {
    day: 11,
    formatKey: "demo_battle",
    formatTitle: "DEMO BATTLE (Голосование)",
    theme: "Публичное голосование аудитории за финалистов DEMO BATTLE",
    goal: "Приток трафика от репостов участников баттла",
    audience: "Фан-базы участников + подписчики канала",
    readyText: "<b>🔥 ПОЛУФИНАЛ DEMO BATTLE — ГОЛОСУЕМ ЗА ЛУЧШИЙ ЗВУК</b>\n\nСлушай сниппеты участников выше и отдавай голос в опросе за трек, который должен забрать главный промо-пакет CXRNER MUSIC!\n\nИтоги подводим завтра в 20:00.",
    cta: "Проголосовать в опросе + репост участниками",
    expectedResult: "400–800 просмотров за счёт шеринга участниками"
  },
  {
    day: 12,
    formatKey: "friday_drop",
    formatTitle: "Пятничный дроп",
    theme: "Кураторская подборка свежих релизов недели #2",
    goal: "Системная пятничная привычка аудитории",
    audience: "Слушатели и артисты лейбла",
    readyText: "<b>❤️‍🔥 ПЯТНИЧНЫЙ ДРОП — CXRNER MUSIC</b>\n\nПятница звучит громко — включаем свежие релизы резидентов:\n\n• <b>Артист — Название</b> — плотный микс с узнаваемой мелодикой.\n\nПоддержи парней реакцией и напиши свой топ-1 этой недели 👇",
    cta: "Прослушивание по смарт-ссылкам + реакции",
    expectedResult: "300+ просмотров, трафик на карточки артистов"
  },
  {
    day: 13,
    formatKey: "congrats",
    formatTitle: "Поздравление с достижениями",
    theme: "Празднование пробития порога слушателей / плейлиста резидентом",
    goal: "Мотивация резидентов и демонстрация результатов промо",
    audience: "Артисты и индустриальное комьюнити",
    readyText: "<b>🏆 НОВАЯ ПЛАНКА РЕЗИДЕНТОВ CXRNER MUSIC</b>\n\nПоздравляем наших артистов с мощным ростом ежемесячной аудитории на стримингах! Системные релизы + грамотный питчинг дают результат.\n\nДальше — больше.",
    cta: "Репост артистом в свой ТГК + поздравления в комментах",
    expectedResult: "Органический репост в канал артиста"
  },
  {
    day: 14,
    formatKey: "edu",
    formatTitle: "Образовательная публикация",
    theme: "Чек-лист идеальной обложки 3000×3000 без отклонения модерацией",
    goal: "Снижение процента правок (needfix) и сохранения поста",
    audience: "Музыканты и дизайнеры обложек",
    readyText: "<b>🎨 5 ОШИБОК НА ОБЛОЖКЕ, ИЗ-ЗА КОТОРЫХ ПЛОЩАДКИ БЛОКИРУЮТ РЕЛИЗ</b>\n\n1. Чужие логотипы брендов, аниме-кадры без лицензии и водяные знаки.\n2. Надписи на обложке не совпадают буква-в-букву с метаданными трека.\n3. Размытый апскейл вместо честных 3000×3000 px.\n4. Лишние пометки «Prod. by / TikTok Version» на арте.\n5. Слишком мелкий текст, нечитаемый в миниатюре 48×48 px.\n\nСохраняй памятку перед отправкой следующего трека.",
    cta: "Сохранить чек-лист в Избранное",
    expectedResult: "Высокий показатель пересылок в чаты музыкантов"
  },
  {
    day: 15,
    formatKey: "announce",
    formatTitle: "Объявления (VA-компиляция)",
    theme: "Набор артистов в тематический VA-альбом лейбла",
    goal: "Массовый сбор эксклюзивных треков и кросс-промо 10 артистов",
    audience: "Продюсеры целевых электронных/рейв/фонк жанров",
    readyText: "<b>❄️ НАБОР В НОВЫЙ VA-АЛЬБОМ CXRNER MUSIC</b>\n\nСобираем 10 сильных продюсеров в единый концептуальный сборник лейбла с общим промо-ударом и питчингом.\n\nУсловия: 100% оригинальный эксклюзив, сплит 70/30, общая промо-кампания.\n\n📥 Заявки принимаем в @moder_cxrner_bot.",
    cta: "Подать заявку на слот в VA-альбоме",
    expectedResult: "8–15 целевых демо-заявок"
  },
  {
    day: 16,
    formatKey: "artist_story",
    formatTitle: "Истории артистов",
    theme: "Разбор создания трека резидента (от идеи в DAW до релиза)",
    goal: "Глубокое вовлечение и человеческое лицо лейбла",
    audience: "Битмейкеры и фанаты",
    readyText: "<b>🎙 КАК СОЗДАВАЛСЯ ТРЕК: БЭКСТЕЙДЖ РЕЗИДЕНТА</b>\n\nПопросили артиста рассказать, с какого сэмпла и синтезатора начался его последний релиз, сколько версий сведения ушло в корзину и как родилась финальная атмосфера.\n\nХочешь такой же разбор своего релиза на CXRNER MUSIC? Пиши после отгрузки @kazumaiq.",
    cta: "Вопросы по продакшену в комментариях",
    expectedResult: "Живая дискуссия продюсеров в комментариях"
  },
  {
    day: 17,
    formatKey: "sample_battle",
    formatTitle: "Sample Battle",
    theme: "Запуск SAMPLE CHALLENGE: 1 сэмпл — 72 часа на бит",
    goal: "Максимальный интерактив продюсерского комьюнити",
    audience: "Битмейкеры и саунд-продюсеры",
    readyText: "<b>🎹 CXRNER SAMPLE CHALLENGE — СТАРТ!</b>\n\n1 сэмпл. Свободный темп. Максимум твоего фирменного стиля.\n\nЗадача: собрать полноценный трек или мощную демку от 1:15 на основе нашего сэмпл-пака.\n\n🏆 Победитель забирает официальный релиз с промо-поддержкой + бонусные CXP в CXRNER DROP!",
    cta: "Скачать сэмпл и сдать работу к дедлайну",
    expectedResult: "350–600 просмотров, приток новых битмейкеров"
  },
  {
    day: 18,
    formatKey: "news",
    formatTitle: "Новости CXRNER MUSIC",
    theme: "Геймификация CXRNER DROP: как артисту получать бонусы и призы",
    goal: "Вовлечение пользователей в веб-платформу лейбла",
    audience: "Подписчики канала и зарегистрированные артисты",
    readyText: "<b>🎮 CXRNER DROP: ОТКРЫВАЙ КЕЙСЫ И ЗАБИРАЙ БОНУСЫ ДЛЯ РЕЛИЗОВ</b>\n\nНа сайте CXRNER MUSIC работает система CXP и коллекционных предметов: связывай Telegram с профилем, выпускай треки и открывай редкие награды (вплоть до бесплатной обложки!).\n\n🌐 Испытать удачу: <a href=\"https://cxrnermusic.vercel.app/\">cxrnermusic.vercel.app</a>",
    cta: "Связать Telegram-аккаунт на сайте",
    expectedResult: "Переходы на сайт и привязка Telegram ID в базу"
  },
  {
    day: 19,
    formatKey: "friday_drop",
    formatTitle: "Пятничный дроп",
    theme: "Кураторская подборка свежих релизов недели #3",
    goal: "Трафик на стриминговые площадки",
    audience: "Вся аудитория канала",
    readyText: "<b>❤️‍🔥 ПЯТНИЧНЫЙ ДРОП — CXRNER MUSIC</b>\n\nОбновляем плейлисты к выходным — свежие релизы команды уже доступны на всех витринах!\n\nЗалетай слушать по ссылкам и ставь реакцию треку, который качает сильнее остальных 🔥",
    cta: "Переход по ссылкам прослушивания",
    expectedResult: "Стабильный пятничный пик охватов 300+"
  },
  {
    day: 20,
    formatKey: "best_comp",
    formatTitle: "Подборка лучших релизов",
    theme: "Ночной плейлист CXRNER: 5 главных дарк-треков каталога",
    goal: "Долгосрочные прослушивания бэк-каталога и сохранения поста",
    audience: "Слушатели ночного фонка и электроники",
    readyText: "<b>💎 НОЧНОЙ КАТАЛОГ CXRNER MUSIC: ТОП-5 ТРЕКОВ</b>\n\nСобрали пятёрку проверенных релизов лейбла для ночной трассы и наушников:\n\n1. <b>UNXPLXYA</b>\n2. <b>MVRTX</b>\n3. <b>Neimeks</b>\n4. <b>Balekajon</b>\n5. <b>STAROX</b>\n\nСохраняй подборку себе, чтобы не потерять.",
    cta: "Сохранить пост + переход на карточку лейбла в Яндекс Музыке",
    expectedResult: "Дополнительные стримы каталогу резидентов"
  },
  {
    day: 21,
    formatKey: "stream_results",
    formatTitle: "Результаты прослушиваний",
    theme: "Суммарная аудитория резидентов CXRNER MUSIC на площадках",
    goal: "Усиление авторитета лейбла в глазах сильных артистов",
    audience: "Артисты с опытом 10k–100k слушателей",
    readyText: "<b>📈 ЦИФРЫ РЕЗИДЕНТОВ CXRNER MUSIC</b>\n\nТоп-артисты нашего каталога стабильно держат сотни тысяч ежемесячных слушателей на Яндекс Музыке и мировых площадках:\n\n• UNXPLXYA — 420 000+\n• MVRTX — 389 000+\n• MC LONE — 348 000+\n• Neimeks — 312 000+\n\nХочешь расти в сильном окружении на честных 70/30? Ждём твой материал в @moder_cxrner_bot.",
    cta: "Подать заявку на дистрибуцию",
    expectedResult: "Привлечение более крупных артистов в ростер"
  },
  {
    day: 22,
    formatKey: "edu",
    formatTitle: "Образовательная публикация",
    theme: "Как разогнать Яндекс «Мою волну» в первые 48 часов релиза",
    goal: "Экспертный охват и репосты",
    audience: "Все выпускающиеся музыканты",
    readyText: "<b>⚡ ПЕРВЫЕ 48 ЧАСОВ РЕЛИЗА: КАК ЗАЦЕПИТЬ «МОЮ ВОЛНУ»</b>\n\nАлгоритм смотрит на дослушиваемость, лайки без скипов и внешний импульс трафика.\n\n• Используй единую смарт-ссылку CXRNER LINK вместо 5 разных URL.\n• Режь сниппет ровно с самого цепкого момента без долгого интро.\n• Проси слушателей нажимать сердечко именно внутри карточки трека.",
    cta: "Поделиться постом с другими артистами",
    expectedResult: "Высокая виральность среди независимых музыкантов"
  },
  {
    day: 23,
    formatKey: "contest",
    formatTitle: "Конкурсы и активности",
    theme: "Розыгрыш промо-пакета, обложки и CXP среди артистов и слушателей",
    goal: "Максимальный прирост новых живых подписчиков (формат-рекордсмен 573+ просм.)",
    audience: "Широкая музыкальная аудитория",
    readyText: "<b>🎁 КОНКУРС ОТ CXRNER MUSIC: ПРОМО, ОБЛОЖКА И CXP</b>\n\nРазыгрываем призы для тех, кто делает и слушает сильную музыку:\n\n🥇 1 место — Индивидуальная обложка 3000×3000 + приоритетное промо релиза.\n🥈 2 место — Featured-слот на сайте + 1 500 CXP.\n🥉 3 место — Telegram Premium + редкий кейс CXRNER DROP.\n\nУсловия: подписка на @cxrnermusic + переслать этот пост другу-музыканту. Итоги через 5 дней!",
    cta: "Подписка на канал + репост другу",
    expectedResult: "500–1 000+ просмотров, +25–60 новых целевых подписчиков"
  },
  {
    day: 24,
    formatKey: "sample_battle",
    formatTitle: "Sample Battle (Финал)",
    theme: "Итоги и лучшие работы участников SAMPLE CHALLENGE",
    goal: "Награждение победителей и удержание комьюнити",
    audience: "Участники и слушатели канала",
    readyText: "<b>🏆 ФИНАЛ SAMPLE CHALLENGE — СЛУШАЕМ ПОБЕДИТЕЛЕЙ!</b>\n\nВы прислали десятки крутых работ из одного сэмпла. Публикуем топ-3 лучших бита и забираем трек победителя на официальную дистрибуцию CXRNER MUSIC!\n\nНапиши в комментах, чей флип зашёл больше всего 👇",
    cta: "Прослушивание финалистов и комментарии",
    expectedResult: "Высокая активность в комментариях и репосты финалистов"
  },
  {
    day: 25,
    formatKey: "artist_invite",
    formatTitle: "Приглашение новых артистов",
    theme: "Реферальная программа для резидентов лейбла",
    goal: "Запуск сарафанного радио среди действующих артистов",
    audience: "Резиденты CXRNER MUSIC",
    readyText: "<b>🤝 ПРИГЛАШАЙ АРТИСТОВ В CXRNER MUSIC — ЗАБИРАЙ ПРОМО И CXP</b>\n\nЗнаешь продюсера или исполнителя с сильным звуком? Приглашай его в команду по своей реферальной ссылке из личного кабинета!\n\nЗа каждый одобренный релиз приглашённого артиста ты получаешь бонусные CXP и приоритетные промо-слоты.",
    cta: "Взять реферальную ссылку в кабинете cxrnermusic.vercel.app",
    expectedResult: "Органические рекомендации от лояльных артистов"
  },
  {
    day: 26,
    formatKey: "friday_drop",
    formatTitle: "Пятничный дроп",
    theme: "Кураторская подборка свежих релизов недели #4",
    goal: "Поддержка новых синглов и рост переходов",
    audience: "Вся аудитория канала",
    readyText: "<b>❤️‍🔥 ПЯТНИЧНЫЙ ДРОП — CXRNER MUSIC</b>\n\nФинальная пятница месяца — забираем в наушники свежие бэнгеры наших резидентов!\n\nСлушай по ссылкам ниже и голосуй реакцией за главный трек недели ⚡",
    cta: "Клики по смарт-ссылкам + реакции",
    expectedResult: "320–450 просмотров"
  },
  {
    day: 27,
    formatKey: "poll_post",
    formatTitle: "Опрос аудитории",
    theme: "Выбор лучшего релиза месяца по версии подписчиков",
    goal: "Соревновательный эффект и репосты артистов месяца",
    audience: "Фан-базы всех артистов, вышедших за месяц",
    readyText: "<b>👑 ЛУЧШИЙ РЕЛИЗ МЕСЯЦА НА CXRNER MUSIC</b>\n\nВыбираем главный бэнгер последних 4 недель! Победитель голосования получает закреп на главной витрине сайта cxrnermusic.vercel.app.\n\nГолосуй ниже 👇",
    cta: "Голосование + репост номинантами в свои соцсети",
    expectedResult: "400–700 просмотров благодаря борьбе номинантов"
  },
  {
    day: 28,
    formatKey: "contest",
    formatTitle: "Конкурсы и активности (Итоги)",
    theme: "Подведение итогов розыгрыша и анонс новых активностей",
    goal: "Прозрачность и доверие аудитории",
    audience: "Все участники конкурса",
    readyText: "<b>🎉 ИТОГИ КОНКУРСА CXRNER MUSIC</b>\n\nПоздравляем победителей! Для получения промо-пакета и призов напишите @kazumaiq.\n\nСпасибо всем за мощную поддержку — в следующем месяце готовим ещё более крупный движ.",
    cta: "Поздравления в комментариях",
    expectedResult: "Закрепление новой аудитории в канале"
  },
  {
    day: 29,
    formatKey: "edu",
    formatTitle: "Образовательная публикация",
    theme: "Content ID и монетизация TikTok / Shorts: где артисты теряют деньги",
    goal: "Демонстрация дополнительных сервисов лейбла",
    audience: "Артисты, чьи треки перезаливают в видео",
    readyText: "<b>💰 CONTENT ID И TIKTOK: КАК НЕ ТЕРЯТЬ ДОХОД СО СВОИХ ТРЕКОВ</b>\n\nКогда твой звук разлетается в тысячах Shorts и Reels без монетизации, ты получаешь охват, но теряешь роялти.\n\nПри дистрибуции через CXRNER MUSIC мы доставляем треки в библиотеки TikTok/Shorts и подключаем защиту авторских прав Content ID на условиях <b>70/30</b>.",
    cta: "Задать вопрос или подать трек в @moder_cxrner_bot",
    expectedResult: "Заявки от фонк/электронных авторов с виральными звуками"
  },
  {
    day: 30,
    formatKey: "stream_results",
    formatTitle: "Результаты месяца",
    theme: "Большой дайджест месяца CXRNER MUSIC + план на следующий месяц",
    goal: "Фиксация прогресса лейбла и сбор заявок на новый месяц",
    audience: "Вся экосистема CXRNER MUSIC",
    readyText: "<b>🚀 ИТОГИ МЕСЯЦА CXRNER MUSIC</b>\n\nЗа эти 30 дней мы выпустили серию сильных релизов, провели баттлы и усилили экосистему лейбла.\n\nСпасибо каждому артисту и слушателю, кто двигает сцену вместе с нами. Приём релизов на следующий месяц уже открыт в @moder_cxrner_bot!",
    cta: "Запланировать релиз следующего месяца через @moder_cxrner_bot",
    expectedResult: "Наполненный пайплайн отгрузок на 3–4 недели вперёд"
  }
];

function computeCalendarDate(dayNum) {
  const sys = getSystemState();
  if (!sys.calendarState.startDate) {
    sys.calendarState.startDate = new Date().toISOString().slice(0, 10);
  }
  const base = new Date(`${sys.calendarState.startDate}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + (dayNum - 1));
  return base.toISOString().slice(0, 10);
}

export function getCalendarDayEntry(dayNum) {
  const idx = Math.max(1, Math.min(30, Number(dayNum) || 1)) - 1;
  const item = THIRTY_DAY_PLAN[idx];
  const sys = getSystemState();
  return {
    ...item,
    date: computeCalendarDate(item.day),
    done: sys.calendarState.completedDays.has(item.day),
    customText: sys.calendarState.customTexts.get(item.day) || null
  };
}

export function buildCalendarWeekView(weekIndex = 0) {
  const w = Math.max(0, Math.min(3, Number(weekIndex) || 0));
  const ranges = [
    [1, 7],
    [8, 14],
    [15, 21],
    [22, 30]
  ];
  const [startDay, endDay] = ranges[w];
  const sys = getSystemState();
  const completedCount = sys.calendarState.completedDays.size;

  const days = [];
  for (let d = startDay; d <= endDay; d++) {
    days.push(getCalendarDayEntry(d));
  }

  const lines = days.map(
    (d) =>
      `${d.done ? "✅" : "🟣"} <b>День ${d.day} (${d.date.slice(5)})</b> · ${esc(d.formatTitle)}\n   <i>${esc(d.theme)}</i>`
  );

  const dayButtons = [];
  for (let i = 0; i < days.length; i += 3) {
    dayButtons.push(
      days
        .slice(i, i + 3)
        .map((d) => btn(`${d.done ? "✅" : "📅"} День ${d.day}`, `cal:day:${d.day}`))
    );
  }

  const weekTabs = [0, 1, 2, 3].map((idx) =>
    btn(idx === w ? `• Нед. ${idx + 1}` : `Нед. ${idx + 1}`, `cal:wk:${idx}`)
  );

  return {
    text: [
      renderHeader("📅 Контент-календарь на 30 дней", `Прогресс: ${completedCount}/30 · Неделя ${w + 1} (Дни ${startDay}–${endDay})`),
      renderCard(lines),
      "Открой любой день, чтобы посмотреть готовый текст, цель, CTA и отправить пост на предпросмотр:"
    ].join("\n"),
    replyMarkup: inlineKeyboard([weekTabs, ...dayButtons, navRow("cs:home")])
  };
}

export function buildCalendarDayDetailView(dayNum) {
  const entry = getCalendarDayEntry(dayNum);
  const weekIdx = entry.day <= 7 ? 0 : entry.day <= 14 ? 1 : entry.day <= 21 ? 2 : 3;
  const activeText = entry.customText || entry.readyText;

  const navDays = [];
  if (entry.day > 1) navDays.push(btn(`⬅️ День ${entry.day - 1}`, `cal:day:${entry.day - 1}`));
  if (entry.day < 30) navDays.push(btn(`День ${entry.day + 1} ➡️`, `cal:day:${entry.day + 1}`));

  const text = [
    renderHeader(`День ${entry.day} · ${entry.date}`, `${entry.done ? "✅ Выполнено" : "🟡 Запланировано"} · ${entry.formatTitle}`),
    renderCard([
      renderKeyValues([
        ["Дата", `<code>${esc(entry.date)}</code>`],
        ["Формат", esc(entry.formatTitle)],
        ["Тема", esc(entry.theme)],
        ["Цель", esc(entry.goal)],
        ["Целевая аудитория", esc(entry.audience)],
        ["CTA", esc(entry.cta)],
        ["Ожидаемый эффект", esc(entry.expectedResult)]
      ])
    ]),
    "<b>Готовый текст публикации:</b>",
    activeText,
    "━━━━━━━━━━━━━━━━━━━━",
    "<i>Публикация проходит строго через черновик и твоё подтверждение:</i>"
  ].join("\n");

  return {
    text,
    replyMarkup: inlineKeyboard([
      [btn("📝 В черновик / На публикацию", `cal:draft:${entry.day}`)],
      [
        btn("⚡ Развернуть с AI", `cal:ai:${entry.day}`),
        btn(entry.done ? "↩️ Снять отметку" : "☑️ Выполнено", `cal:done:${entry.day}`)
      ],
      navDays,
      [btn(`⬅️ К Неделе ${weekIdx + 1}`, `cal:wk:${weekIdx}`), btn("🏠 Главное меню", "nav:home")]
    ])
  };
}

export async function handleCalendarCallback({ queryId, userId, chatId, messageId, data, env }) {
  if (data === "cal:home") {
    clearActiveFlow(userId);
    navigateTo(userId, "cal:home");
    await answerCallbackQuery(env, queryId);
    const view = buildCalendarWeekView(0);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cal:wk:")) {
    const wk = Number(data.slice("cal:wk:".length)) || 0;
    await answerCallbackQuery(env, queryId, `Неделя ${wk + 1}`);
    const view = buildCalendarWeekView(wk);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cal:day:")) {
    const day = Number(data.slice("cal:day:".length)) || 1;
    navigateTo(userId, `cal:day:${day}`);
    await answerCallbackQuery(env, queryId);
    const view = buildCalendarDayDetailView(day);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cal:done:")) {
    const day = Number(data.slice("cal:done:".length)) || 1;
    const set = getSystemState().calendarState.completedDays;
    if (set.has(day)) set.delete(day);
    else set.add(day);
    await answerCallbackQuery(env, queryId, set.has(day) ? "✅ День отмечен выполненным" : "Отметка снята");
    const view = buildCalendarDayDetailView(day);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cal:draft:")) {
    const day = Number(data.slice("cal:draft:".length)) || 1;
    const entry = getCalendarDayEntry(day);
    const draft = saveDraft({
      id: generateShortId("dr"),
      ownerId: String(userId),
      templateKey: entry.formatKey,
      brief: `День ${entry.day} (${entry.date}): ${entry.theme}. Цель: ${entry.goal}. CTA: ${entry.cta}`,
      headlines: [],
      text: entry.customText || entry.readyText,
      primaryUrl: "https://cxrnermusic.vercel.app/",
      coverUrl: "",
      photoFileId: "",
      status: "draft"
    });
    recordEvent("calendar_to_draft", `Day ${entry.day} -> Draft`, userId);
    await answerCallbackQuery(env, queryId, "Перенесено в черновик для проверки!");
    const view = await buildDraftPreviewScreen(draft, userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cal:ai:")) {
    const day = Number(data.slice("cal:ai:".length)) || 1;
    const entry = getCalendarDayEntry(day);

    const rl = checkRateLimit(userId, "ai");
    if (!rl.allowed) {
      await answerCallbackQuery(env, queryId, `Подожди ${rl.retryAfterSec} сек.`, true);
      return;
    }

    await answerCallbackQuery(env, queryId, "Генерирую расширенный пост…");
    await editMessageText(
      env,
      chatId,
      messageId,
      `📅 <b>Контент-календарь</b> · Прорабатываю полный авторский пост для Дня ${entry.day}…`
    );
    await sendChatAction(env, chatId, "typing");

    const prompt = [
      `Разверни и усиль публикацию Дня ${entry.day} контент-плана @cxrnermusic в фирменном Brand Voice.`,
      `Формат: ${entry.formatTitle}`,
      `Тема: ${entry.theme}`,
      `Цель: ${entry.goal}`,
      `Целевая аудитория: ${entry.audience}`,
      `CTA: ${entry.cta}`,
      `Базовый набросок:\n${entry.readyText}`,
      "",
      "Верни ТОЛЬКО готовый Telegram HTML-пост."
    ].join("\n\n");

    const aiPost = await generateReply(prompt, env, {
      userId,
      systemInstructionOverride: buildBrandVoiceSystemPrompt(),
      temperature: 0.75,
      maxOutputTokens: 1200,
      skipHistory: true,
      isInternalTask: true
    });

    const cleanHtml = normalizeTelegramPostHtml(aiPost);
    getSystemState().calendarState.customTexts.set(day, cleanHtml);

    const view = buildCalendarDayDetailView(day);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
  }
}

handleCalendarCallback.renderScreen = async (screenName) => {
  if (screenName.startsWith("cal:day:")) {
    return buildCalendarDayDetailView(Number(screenName.slice("cal:day:".length)) || 1);
  }
  return buildCalendarWeekView(0);
};
