import { QUESTIONS, QUESTION_COUNT } from './questions.js';
import qrcode from './vendor/qrcode.mjs';

/* Make the vendored encoder UTF-8 safe for arbitrary public URLs. */
qrcode.stringToBytes = (value) => Array.from(new TextEncoder().encode(value));

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

/* Storage can throw in private mode or when blocked; never break the quiz for it. */
const store = {
  get(key) { try { return window.localStorage.getItem(key); } catch (_) { return null; } },
  set(key, value) { try { window.localStorage.setItem(key, value); } catch (_) { /* ignore */ } },
  remove(key) { try { window.localStorage.removeItem(key); } catch (_) { /* ignore */ } },
};

const state = {
  role: null,              // 'host' | 'player'
  code: null,
  hostToken: null,
  playerToken: null,
  playerId: null,
  room: null,
  config: { publicBaseUrl: '', lanUrls: [] },
  shareUrl: store.get('sida:shareUrl') || '',
  sound: store.get('sida:sound') !== 'off',
  limit: 'unlimited',
  hostPlays: false,
  answers: {},
  draftLoadedFor: null,
  quizBuiltFor: null,
  submitted: false,
  renderedQuestion: -1,
  renderedScreen: '',
  lobbySignature: '',
  clockOffset: 0,
  timerId: null,
  expired: false,
  factIndex: 0,
  source: null,
  audio: null,
  toastCount: 0,
  countToken: 0,
  streamFailures: 0,
  streamReady: false,
  streamWatchdog: null,
  pollTimer: null,
  verifyingRoom: false,
  lang: store.get('sida:lang') === 'fr' ? 'fr' : 'ar',
};

const OPTION_LETTERS = ['A', 'B', 'C', 'D'];
const AVATAR_COLORS = ['#b4232a', '#1f6f64', '#a8720c', '#8e5a9e', '#c25a4a', '#2f7d8a', '#9c6b3f', '#6b7f3a'];
const TITLES = {
  ar: ['بطل التوعية الصحية', 'سفير الوقاية', 'نجم التثقيف الصحي'],
  fr: ['Champion de la prévention', 'Ambassadeur de la prévention', 'Étoile de la sensibilisation'],
};

/* ------------------------------------------------------------------------- */
/* Home language (Arabic / French)                                           */
/* ------------------------------------------------------------------------- */
const LANG_FR = {
  homeAria: 'Accueil',
  brand: 'Défi Prévention',
  brandSub: 'Quiz santé',
  menuEyebrow: 'Quiz de sensibilisation en direct',
  heroTitleA: 'La prévention',
  heroTitleB: 'commence par une question.',
  heroLead: 'Sept questions courtes sur le VIH. Créez une salle, partagez le code et suivez les résultats en direct.',
  hostAction: 'Créer une salle',
  hostActionSub: 'Créez votre salle et pilotez le quiz',
  joinAction: 'Rejoindre une salle',
  joinActionSub: 'Saisissez le code ou scannez le QR',
  step1: 'Créez une salle',
  step1Sub: 'Nom et nombre de joueurs',
  step2: 'Partagez le code',
  step2Sub: 'ou le QR code',
  step3: 'Jouez et gagnez',
  step3Sub: 'Résultats en direct',
  visualPill: 'Sensibilisation santé',
  visualLive: 'Quiz en direct',
  visualKicker: 'Virus de l’immunodéficience humaine',
  visualHeading: 'Savoir.<br />Protéger.<br />Partager.',
  visualFact1: '7 questions',
  visualFact2: 'Résultats instantanés',
  visualFact3: 'Multijoueur',
  factTitle: 'Le saviez-vous ?',
  heroBadgeCount: '7 questions',
  heroBadgeTime: '5 minutes pour tous',
  aboutEyebrow: 'L’essentiel',
  aboutTitle: 'Qu’est-ce que le VIH (SIDA) ?',
  aboutLead: 'Le VIH attaque les cellules immunitaires du corps. Sans traitement, il peut évoluer vers le SIDA ; avec un traitement régulier, une personne séropositive vit normalement.',
  about1Title: 'Comment se transmet-il ?',
  about1Text: 'Par le sang, des rapports non protégés ou le partage de seringues, et de la mère à l’enfant pendant la grossesse, l’accouchement ou l’allaitement.',
  about2Title: 'Comment ne se transmet-il pas ?',
  about2Text: 'Il ne se transmet pas par une poignée de main, un câlin, le partage de nourriture, l’air, les toilettes ou les piqûres de moustiques.',
  about3Title: 'Le traitement',
  about3Text: 'Le traitement antirétroviral rend la charge virale indétectable, protège l’immunité et empêche la transmission à autrui.',
  about4Title: 'La stigmatisation',
  about4Text: 'Le dépistage et le traitement sont accessibles à tous. La stigmatisation et les paroles blessantes font plus de mal que le virus.',
  footerBrand: 'Défi Prévention',
  footerAbout: 'Un quiz interactif pour mieux faire connaître le VIH (SIDA), dans le cadre d’une initiative de sensibilisation ouverte à tous.',
  footerNavTitle: 'Liens rapides',
  footerNavAbout: 'En savoir plus',
  footerMsgTitle: 'Message de prévention',
  footerMsgText: 'Le dépistage précoce et un traitement régulier protègent votre santé et celle de vos proches. Renseignez-vous auprès de sources médicales fiables.',
  footerRights: '© 2026 Défi Prévention — Tous droits réservés',
  footerDisclaimer: 'Contenu de sensibilisation — ne remplace pas un avis médical',
  soundAria: 'Activer ou couper le son',
  footerAria: 'Informations du site',
  howAria: 'Comment fonctionne le quiz',
  fact1: 'Le traitement antirétroviral protège l’immunité et empêche la transmission à autrui.',
  fact2: 'Le virus ne se transmet pas par une poignée de main, un câlin ou le partage de nourriture.',
  fact3: 'Un dépistage précoce permet de commencer le traitement au bon moment.',
  fact4: 'Le ruban rouge est le symbole international de solidarité avec les personnes séropositives.',
  heroAlt: 'Personne tenant une pancarte de sensibilisation au ruban rouge',
  about1Alt: 'Échantillons de sang pour un test du VIH',
  about2Alt: 'Amis qui se serrent la main et se font un câlin',
  about3Alt: 'Comprimés d’antirétroviraux',
  about4Alt: 'Personne portant le ruban rouge en soutien',
  back: 'Retour',
  backToMenu: 'Retour au menu',
  createEyebrow: 'Configuration',
  createTitle: 'Préparez votre salle',
  createLead: 'Choisissez le nom de la salle, votre rôle, le nombre de joueurs et la durée.',
  roomNameLabel: 'Nom de la salle',
  roomNamePlaceholder: 'Ex. : Équipe prévention 1',
  hostRoleLabel: 'Rôle de l’hôte',
  hostOnly: 'Hôte uniquement',
  hostOnlySub: 'Gère les questions et les résultats',
  hostPlays: 'Hôte et joueur',
  hostPlaysSub: 'Vous jouez et concourez avec les autres',
  hostNameLabel: 'Votre nom de joueur',
  hostNamePlaceholder: 'Hôte',
  playerCountLabel: 'Nombre de joueurs',
  unlimited: 'Illimité ∞',
  durationLabel: 'Durée du quiz',
  durationNote: 'Un seul temps pour les 7 questions',
  durationValue: '5 minutes pour répondre à toutes les questions',
  setupPreviewTitle: 'Aperçu de votre configuration',
  setupRoleLabel: 'Votre rôle',
  setupPlayersLabel: 'Joueurs',
  setupTimeLabel: 'Durée du quiz',
  createAction: 'Créer la salle',
  joinEyebrow: 'Rejoindre une salle',
  joinTitle: 'Rejoignez la salle',
  joinLead: 'Saisissez le code partagé par l’hôte.',
  joinBanner: 'La prévention, à jouer entre amis',
  roomCodeLabel: 'Code de la salle',
  joinNameLabel: 'Votre nom dans le quiz',
  joinNamePlaceholder: 'Votre nom',
  joinActionBtn: 'Entrer dans la salle',
  joinHint: 'Si vous ouvrez le lien depuis votre téléphone, le code se remplit automatiquement.',
  lobbyEyebrow: 'Salle d’attente',
  liveTag: 'En direct',
  lobbyTitle: 'En attente des joueurs',
  lobbyBannerKicker: 'La prévention commence ici',
  lobbyBannerTitle: 'Partagez le code et commencez ensemble',
  qrScan: 'Scannez pour rejoindre',
  qrScanSub: 'Ouvre le lien avec le code de la salle',
  qrLoading: 'Génération du code…',
  copyCodeAria: 'Copier le code de la salle',
  copyInviteLink: 'Copier le lien d’invitation',
  downloadQr: 'Télécharger le QR',
  shareLinkLabel: 'Lien de partage',
  playersLabel: 'Joueurs',
  startAction: 'Lancer le quiz',
  spectatorNote: 'Vous êtes dans la salle. Attendez que l’hôte lance le quiz…',
  timerAria: 'Temps restant du quiz',
  timeRemaining: 'Temps restant',
  hostProgressTitle: 'Suivi des joueurs',
  hostProgressSub: 'Mise à jour automatique',
  submitAnswers: 'Envoyer les réponses',
  finalEyebrow: 'Quiz terminé',
  finalEyebrowB: 'Résultats finaux',
  finalTitle: 'Champions de la prévention',
  reviewTitle: 'Correction des réponses',
  reviewSub: 'La bonne réponse à chaque question',
  restTitle: 'Les autres joueurs',
  restSub: '4e place et suivantes',
  copyResult: 'Copier le résultat',
  newRoom: 'Nouvelle salle',
};

const LANG_TITLES = {
  ar: 'تحدي التوعية | مسابقة صحية مباشرة',
  fr: 'Défi Prévention | Quiz santé en direct',
};

const LANG_DESCRIPTIONS = {
  ar: 'مسابقة توعية صحية مباشرة حول فيروس نقص المناعة: أنشئ غرفة، شارك رمز QR، وتنافس في سبعة أسئلة.',
  fr: 'Quiz de sensibilisation en direct sur le VIH : créez une salle, partagez un QR code et répondez à sept questions.',
};

/* Dynamic interface strings (JS-rendered text, toasts, status lines). */
const UI = {
  ar: {
    copyDefault: 'تم النسخ',
    copyFailed: 'تعذر النسخ تلقائيًا. انسخ الرابط يدويًا.',
    sessionExpired: 'انتهت صلاحية جلستك. أعد الدخول من جديد.',
    roomGone: 'لم تعد الغرفة موجودة. أنشئ غرفة جديدة.',
    roomExpired: 'انتهت صلاحية الغرفة. أنشئ غرفة جديدة.',
    netTimeout: 'انتهت مهلة الاتصال. تحقق من الشبكة.',
    netFail: 'تعذر الاتصال بالسيرفر. تحقق من الشبكة.',
    badResponse: 'استجابة غير صالحة من السيرفر.',
    generic: 'حدث خطأ في الاتصال.',
    roomLabel: 'غرفة',
    connected: 'متصل بالسيرفر',
    noServer: 'السيرفر غير متصل',
    reconnecting: 'جارٍ إعادة الاتصال…',
    serverUnreachable: 'تعذر الوصول للسيرفر',
    lobbyEmpty: 'لا يوجد لاعبون بعد. شارك رمز الغرفة أو كود QR للبدء.',
    hostTag: 'المضيف',
    readyTag: 'جاهز',
    playerCount: (n, m) => `${n} من ${m}`,
    startLocked: 'لا يمكن البدء حتى ينضم لاعب واحد على الأقل.',
    startReady: (n) => `جاهز للبدء — ${n} لاعب، ولكم 5 دقائق للإجابة عن الأسئلة السبعة.`,
    qrAria: 'رمز QR للانضمام إلى الغرفة',
    qrFail: (m) => `تعذر إنشاء الرمز: ${m}`,
    setupHostOnly: 'مضيف فقط',
    setupHostPlays: 'مضيف ولاعب',
    setupUnlimited: 'غير محدود',
    setupPlayersCount: (n) => `${n} لاعبين`,
    setupTime: '5 دقائق',
    setupReady: 'كل شيء جاهز! يمكنك إنشاء الغرفة.',
    setupNeedRoom: 'اكتب اسم الغرفة لإتمام الإعداد',
    setupNeedHost: 'اكتب اسمك كلاعب لإتمام الإعداد',
    tagUnanswered: 'بدون إجابة',
    tagChosen: (k) => `اخترت ${k}`,
    hostPanelEmpty: 'لا يوجد لاعبون بعد.',
    hostChip: 'مضيف',
    hostDone: 'أنهى',
    answeredCount: (c, t) => `${c} من ${t}`,
    statusHostOnly: (c, t) => `${c} من ${t} أنهوا الإجابات. ستظهر النتائج تلقائيًا عند اكتمال الجميع أو انتهاء الوقت.`,
    statusSent: 'تم إرسال إجاباتك. انتظر بقية اللاعبين لعرض النتائج.',
    statusExpired: 'انتهى الوقت. تُحتسب الإجابات المسجلة.',
    statusAll: 'أجبت عن جميع الأسئلة. اضغط «إرسال الإجابات» لإنهاء دورك.',
    statusProgress: (a, t) => `أجبت عن ${a} من ${t}. يمكنك تغيير اختياراتك قبل الإرسال.`,
    hostOnlyBadge: 'غرفة مباشرة',
    hostOnlyTitle: 'المشاركون يجيبون على الأسئلة',
    hostOnlyNote: 'سيظهر الترتيب النهائي تلقائيًا عندما ينهي جميع اللاعبين أو ينتهي الوقت.',
    counterDone: 'أنهوا',
    counterAnswered: 'أجبت',
    qBadge: '5 دقائق لكل الأسئلة',
    qTitle: 'أجب عن الأسئلة السبعة قبل انتهاء الوقت',
    qNote: 'يمكنك التنقل بين الأسئلة وتغيير إجاباتك قبل الإرسال. تُغلق الإجابات تلقائيًا عند انتهاء الوقت.',
    submitFirst: 'أجب عن جميع الأسئلة أولًا.',
    sentToast: 'تم إرسال إجاباتك',
    finalPlayers: (n) => (n === 1 ? 'لاعب' : 'لاعبين'),
    finalQuestions: 'أسئلة',
    finalTop: 'أعلى نتيجة',
    finalAccuracy: 'دقة الإجابات',
    ofTotal: (n) => ` من ${n}`,
    podiumRank: (n) => `المركز ${n}`,
    points: (n) => `${n} نقطة`,
    noPodium: 'لم يشارك أي لاعب في هذه الغرفة.',
    noRest: 'لا يوجد لاعبون إضافيون — الجميع على المنصة.',
    reviewEmpty: 'لم تُجب',
    reviewCorrect: 'إجابتك صحيحة',
    reviewWrong: (k) => `إجابتك ${k}`,
    resultTitle: (name) => `نتائج ${name}`,
    resultLine: (i, name, score, total) => `${i}. ${name} — ${score} من ${total}`,
    leaveConfirm: 'هل تريد الخروج من الغرفة؟ ستفقد جلستك الحالية.',
    soundOn: 'تم تشغيل الصوت',
    soundOff: 'تم كتم الصوت',
    needRoomName: 'اكتب اسم الغرفة أولًا.',
    needHostName: 'اكتب اسمك كلاعب.',
    needCode: 'أدخل رمز غرفة من 6 حروف.',
    needName: 'اكتب اسمك أولًا.',
    previewWaiting: 'في انتظار اللاعبين',
    previewPlaying: 'المسابقة جارية',
    previewFinished: 'انتهت المسابقة',
    previewUnavailable: 'غير متاحة',
    previewJoinable: (name, label, n) => `${name} — ${label} (${n} لاعب)`,
    previewBlocked: (name, label) => `${name} — ${label}. لا يمكن الانضمام الآن.`,
    previewNotFound: 'لم يتم العثور على غرفة بهذا الرمز.',
    previewError: 'تعذر التحقق من الغرفة. تحقق من الشبكة.',
    copyCodeLabel: 'تم نسخ رمز الغرفة',
    copyLinkLabel: 'تم نسخ رابط الدعوة',
    qrDownloaded: 'تم تنزيل رمز QR',
    shareReset: 'تم استخدام رابط السيرفر الحالي',
    invalidUrl: 'رابط غير صالح. استخدم رابطًا يبدأ بـ http أو https.',
    shareUpdated: 'تم تحديث رابط المشاركة ورمز QR',
    restoreExpired: 'انتهت صلاحية الغرفة السابقة.',
    sessionEnded: 'انتهت جلستك في هذه الغرفة.',
    bootError: 'تعذر الاتصال بالسيرفر. تأكد من تشغيل السيرفر.',
    copyResultLabel: 'تم نسخ النتيجة',
    guestHost: 'المضيف',
  },
  fr: {
    copyDefault: 'Copié',
    copyFailed: 'Copie automatique impossible. Copiez le lien manuellement.',
    sessionExpired: 'Votre session a expiré. Reconnectez-vous.',
    roomGone: 'Cette salle n’existe plus. Créez-en une nouvelle.',
    roomExpired: 'Cette salle a expiré. Créez-en une nouvelle.',
    netTimeout: 'Délai de connexion dépassé. Vérifiez le réseau.',
    netFail: 'Impossible de joindre le serveur. Vérifiez le réseau.',
    badResponse: 'Réponse invalide du serveur.',
    generic: 'Une erreur de connexion est survenue.',
    roomLabel: 'Salle',
    connected: 'Connecté au serveur',
    noServer: 'Serveur hors ligne',
    reconnecting: 'Reconnexion…',
    serverUnreachable: 'Serveur inaccessible',
    lobbyEmpty: 'Aucun joueur pour l’instant. Partagez le code ou le QR pour commencer.',
    hostTag: 'Hôte',
    readyTag: 'Prêt',
    playerCount: (n, m) => `${n} sur ${m}`,
    startLocked: 'Impossible de lancer avant qu’au moins un joueur ait rejoint.',
    startReady: (n) => `Prêt — ${n} joueur${n > 1 ? 's' : ''}, 5 minutes pour répondre aux 7 questions.`,
    qrAria: 'QR code pour rejoindre la salle',
    qrFail: (m) => `Impossible de générer le code : ${m}`,
    setupHostOnly: 'Hôte uniquement',
    setupHostPlays: 'Hôte et joueur',
    setupUnlimited: 'Illimité',
    setupPlayersCount: (n) => `${n} joueurs`,
    setupTime: '5 minutes',
    setupReady: 'Tout est prêt ! Vous pouvez créer la salle.',
    setupNeedRoom: 'Saisissez le nom de la salle pour continuer',
    setupNeedHost: 'Saisissez votre nom de joueur pour continuer',
    tagUnanswered: 'Sans réponse',
    tagChosen: (k) => `Choix ${k}`,
    hostPanelEmpty: 'Aucun joueur pour l’instant.',
    hostChip: 'Hôte',
    hostDone: 'Terminé',
    answeredCount: (c, t) => `${c} sur ${t}`,
    statusHostOnly: (c, t) => `${c} sur ${t} ont terminé. Les résultats s’affichent dès que tout le monde a fini ou à la fin du temps.`,
    statusSent: 'Vos réponses sont envoyées. Attendez les autres joueurs pour voir les résultats.',
    statusExpired: 'Le temps est écoulé. Les réponses enregistrées sont comptabilisées.',
    statusAll: 'Vous avez répondu à toutes les questions. Appuyez sur « Envoyer les réponses » pour terminer.',
    statusProgress: (a, t) => `Vous avez répondu à ${a} sur ${t}. Vous pouvez modifier vos choix avant l’envoi.`,
    hostOnlyBadge: 'Salle en direct',
    hostOnlyTitle: 'Les participants répondent aux questions',
    hostOnlyNote: 'Le classement final s’affichera dès que tous les joueurs auront terminé ou à la fin du temps.',
    counterDone: 'Terminé',
    counterAnswered: 'Répondu',
    qBadge: '5 minutes pour toutes les questions',
    qTitle: 'Répondez aux 7 questions avant la fin du temps',
    qNote: 'Parcourez les questions et modifiez vos réponses avant l’envoi. Les réponses se ferment automatiquement à la fin du temps.',
    submitFirst: 'Répondez d’abord à toutes les questions.',
    sentToast: 'Vos réponses ont été envoyées',
    finalPlayers: (n) => `${n === 1 ? 'joueur' : 'joueurs'}`,
    finalQuestions: 'questions',
    finalTop: 'Meilleur score',
    finalAccuracy: 'Précision',
    ofTotal: (n) => ` sur ${n}`,
    podiumRank: (n) => (n === 1 ? '1re place' : `${n}e place`),
    points: (n) => `${n} point${n > 1 ? 's' : ''}`,
    noPodium: 'Aucun joueur n’a participé à cette salle.',
    noRest: 'Aucun autre joueur — tout le monde est sur le podium.',
    reviewEmpty: 'Sans réponse',
    reviewCorrect: 'Votre réponse est correcte',
    reviewWrong: (k) => `Votre réponse : ${k}`,
    resultTitle: (name) => `Résultats — ${name}`,
    resultLine: (i, name, score, total) => `${i}. ${name} — ${score} sur ${total}`,
    leaveConfirm: 'Voulez-vous quitter la salle ? Votre session actuelle sera perdue.',
    soundOn: 'Son activé',
    soundOff: 'Son coupé',
    needRoomName: 'Saisissez d’abord le nom de la salle.',
    needHostName: 'Saisissez votre nom de joueur.',
    needCode: 'Saisissez un code de salle de 6 caractères.',
    needName: 'Saisissez d’abord votre nom.',
    previewWaiting: 'En attente des joueurs',
    previewPlaying: 'Quiz en cours',
    previewFinished: 'Quiz terminé',
    previewUnavailable: 'Indisponible',
    previewJoinable: (name, label, n) => `${name} — ${label} (${n} joueur${n > 1 ? 's' : ''})`,
    previewBlocked: (name, label) => `${name} — ${label}. Impossible de rejoindre pour l’instant.`,
    previewNotFound: 'Aucune salle trouvée avec ce code.',
    previewError: 'Impossible de vérifier la salle. Vérifiez le réseau.',
    copyCodeLabel: 'Code de la salle copié',
    copyLinkLabel: 'Lien d’invitation copié',
    qrDownloaded: 'QR code téléchargé',
    shareReset: 'Lien actuel du serveur utilisé',
    invalidUrl: 'Lien invalide. Utilisez une adresse commençant par http ou https.',
    shareUpdated: 'Lien de partage et QR code mis à jour',
    restoreExpired: 'La salle précédente a expiré.',
    sessionEnded: 'Votre session dans cette salle est terminée.',
    bootError: 'Impossible de joindre le serveur. Vérifiez qu’il est démarré.',
    copyResultLabel: 'Résultat copié',
    guestHost: 'Hôte',
  },
};

function t(key, ...args) {
  const table = UI[state.lang] || UI.ar;
  const entry = table[key] ?? UI.ar[key];
  return typeof entry === 'function' ? entry(...args) : entry;
}

function isFr() {
  return state.lang === 'fr';
}

function questionTitle(question) {
  return isFr() && question.titleFr ? question.titleFr : question.title;
}

function questionNote(question) {
  return isFr() && question.noteFr ? question.noteFr : question.note;
}

function questionAlt(question) {
  return isFr() && question.imageAltFr ? question.imageAltFr : question.imageAlt;
}

function optionText(option) {
  return isFr() && option.textFr ? option.textFr : option.text;
}

function currentLang() {
  return state.lang === 'fr' ? 'fr' : 'ar';
}

function applyLanguage(lang, { persist = true } = {}) {
  state.lang = lang === 'fr' ? 'fr' : 'ar';
  if (persist) store.set('sida:lang', state.lang);
  const fr = state.lang === 'fr';

  $$('[data-i18n]').forEach((node) => {
    const key = node.dataset.i18n;
    if (node.dataset.i18nAr === undefined) node.dataset.i18nAr = node.textContent;
    node.textContent = fr && LANG_FR[key] ? LANG_FR[key] : node.dataset.i18nAr;
  });
  $$('[data-i18n-html]').forEach((node) => {
    const key = node.dataset.i18nHtml;
    if (node.dataset.i18nAr === undefined) node.dataset.i18nAr = node.innerHTML;
    node.innerHTML = fr && LANG_FR[key] ? LANG_FR[key] : node.dataset.i18nAr;
  });
  $$('[data-i18n-aria]').forEach((node) => {
    const key = node.dataset.i18nAria;
    if (node.dataset.i18nArAria === undefined) node.dataset.i18nArAria = node.getAttribute('aria-label') || '';
    node.setAttribute('aria-label', fr && LANG_FR[key] ? LANG_FR[key] : node.dataset.i18nArAria);
  });
  $$('[data-i18n-title]').forEach((node) => {
    const key = node.dataset.i18nTitle;
    if (node.dataset.i18nArTitle === undefined) node.dataset.i18nArTitle = node.getAttribute('title') || '';
    node.setAttribute('title', fr && LANG_FR[key] ? LANG_FR[key] : node.dataset.i18nArTitle);
  });
  $$('[data-i18n-placeholder]').forEach((node) => {
    const key = node.dataset.i18nPlaceholder;
    if (node.dataset.i18nArPlaceholder === undefined) node.dataset.i18nArPlaceholder = node.getAttribute('placeholder') || '';
    node.setAttribute('placeholder', fr && LANG_FR[key] ? LANG_FR[key] : node.dataset.i18nArPlaceholder);
  });
  $$('[data-i18n-alt]').forEach((node) => {
    const key = node.dataset.i18nAlt;
    if (node.dataset.i18nArAlt === undefined) node.dataset.i18nArAlt = node.getAttribute('alt') || '';
    node.setAttribute('alt', fr && LANG_FR[key] ? LANG_FR[key] : node.dataset.i18nArAlt);
  });

  const root = document.documentElement;
  root.classList.toggle('lang-fr', fr);
  root.lang = fr ? 'fr' : 'ar';
  root.dir = fr ? 'ltr' : 'rtl';
  document.title = LANG_TITLES[state.lang];
  const desc = $('meta[name="description"]');
  if (desc) desc.setAttribute('content', LANG_DESCRIPTIONS[state.lang]);
  $$('#langSwitch .lang-btn').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.lang === state.lang);
    button.setAttribute('aria-pressed', String(button.dataset.lang === state.lang));
  });

  state.lobbySignature = '';
  state.quizBuiltFor = null;
  updateSetupPreview();
  updateRoomPill();
  if (state.room) {
    if (state.renderedScreen === 'lobby') renderLobby();
    else if (state.renderedScreen === 'question') renderQuestion();
    else if (state.renderedScreen === 'final') renderFinal(false);
  }
  renderFact(0, true);
  renderSoundIcon();
}

function initLanguage() {
  const buttons = $$('#langSwitch .lang-btn');
  if (!buttons.length) return;
  buttons.forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.lang === state.lang) return;
      applyLanguage(button.dataset.lang);
      beep(640, 0.05);
    });
  });
  applyLanguage(currentLang());
}


/* ------------------------------------------------------------------------- */
/* Utilities                                                                 */
/* ------------------------------------------------------------------------- */
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function icon(name, className = '') {
  return `<svg class="icon ${className}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

function toast(message, type = '') {
  const area = $('#toastArea');
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  area.append(node);
  state.toastCount += 1;
  setTimeout(() => {
    node.classList.add('out');
    setTimeout(() => node.remove(), 320);
  }, 3600);
}

function sessionLost(error) {
  if (error.status === 403) {
    toast(t('sessionExpired'), 'error');
    exitToMenu(true);
    return true;
  }
  if (error.status === 404) {
    toast(t('roomGone'), 'error');
    exitToMenu(true);
    return true;
  }
  return false;
}

function beep(frequency = 660, duration = 0.09, wave = 'sine') {
  if (!state.sound) return;
  try {
    if (!state.audio) state.audio = new (window.AudioContext || window.webkitAudioContext)();
    const ctx = state.audio;
    if (ctx.state === 'suspended') ctx.resume();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = wave;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start();
    oscillator.stop(ctx.currentTime + duration + 0.02);
  } catch (_) { /* audio is optional */ }
}

function chord() {
  beep(523, 0.12);
  setTimeout(() => beep(659, 0.12), 90);
  setTimeout(() => beep(784, 0.18), 180);
}

function confetti(amount = 70) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const layer = $('#confettiLayer');
  const colors = ['#b4232a', '#d46a5f', '#1f6f64', '#a8720c', '#8e5a9e', '#e7b7a8'];
  for (let i = 0; i < amount; i += 1) {
    const piece = document.createElement('i');
    piece.className = 'confetti';
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.background = colors[i % colors.length];
    piece.style.setProperty('--drift', `${(Math.random() - 0.5) * 260}px`);
    piece.style.animationDuration = `${2.2 + Math.random() * 2.4}s`;
    piece.style.animationDelay = `${Math.random() * 0.9}s`;
    piece.style.opacity = String(0.6 + Math.random() * 0.4);
    layer.append(piece);
    setTimeout(() => piece.remove(), 5600);
  }
}

function avatarColor(id) {
  let hash = 0;
  for (let i = 0; i < String(id).length; i += 1) hash = (hash * 31 + String(id).charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

function initials(name) {
  const parts = String(name).trim().split(/\s+/);
  return (parts[0]?.[0] || '?') + (parts[1]?.[0] || '');
}

function avatarHtml(player, className = 'player-avatar') {
  return `<span class="${className}" style="background:${avatarColor(player.id)}">${escapeHtml(initials(player.name))}</span>`;
}

async function copyText(text, label = t('copyDefault')) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      toast(label, 'success');
      return;
    }
    throw new Error('clipboard unavailable');
  } catch (_) {
    const input = document.createElement('textarea');
    input.value = text;
    input.setAttribute('readonly', '');
    input.style.position = 'fixed';
    input.style.top = '0';
    input.style.left = '0';
    input.style.opacity = '0';
    document.body.append(input);
    input.select();
    input.setSelectionRange(0, input.value.length);
    let copied = false;
    try { copied = document.execCommand('copy'); } catch (_) { copied = false; }
    input.remove();
    if (copied) toast(label, 'success');
    else toast(t('copyFailed'), 'error');
  }
}

function showScreen(name) {
  const changed = state.renderedScreen !== name;
  $$('.screen').forEach((screen) => screen.classList.remove('active'));
  const target = $(`#screen-${name}`);
  if (!target) return;
  target.classList.add('active');
  state.renderedScreen = name;
  $('#exitBtn').hidden = name === 'menu';
  const langSwitch = $('#langSwitch');
  if (langSwitch) langSwitch.hidden = name !== 'menu';
  if (changed) window.scrollTo({ top: 0, behavior: 'auto' });
}

function updateRoomPill() {
  const pill = $('#roomPill');
  if (state.code && state.room) {
    pill.hidden = false;
    pill.innerHTML = `<span class="room-pill-label">${t('roomLabel')}</span><strong>${state.code}</strong>`;
  } else {
    pill.hidden = true;
  }
}

function setConnection(online, text) {
  const dot = $('#connectionDot');
  const label = $('#connectionState');
  if (dot) dot.classList.toggle('is-offline', !online);
  if (label) label.textContent = text || (online ? t('connected') : t('noServer'));
}

function renderSoundIcon() {
  const slot = $('#soundIcon');
  if (slot) slot.innerHTML = icon(state.sound ? 'volume' : 'volume-off');
}

/* ------------------------------------------------------------------------- */
/* API                                                                       */
/* ------------------------------------------------------------------------- */
function withTokens(path) {
  const params = new URLSearchParams();
  if (state.hostToken) params.set('hostToken', state.hostToken);
  if (state.playerToken) params.set('playerToken', state.playerToken);
  const query = params.toString();
  return query ? `${path}${path.includes('?') ? '&' : '?'}${query}` : path;
}

async function api(path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeout ?? 12000);
  let response;
  try {
    response = await fetch(withTokens(path), {
      method: options.method || 'GET',
      headers: options.body ? { 'Content-Type': 'application/json' } : {},
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw new Error(t('netTimeout'));
    throw new Error(t('netFail'));
  } finally {
    clearTimeout(timeout);
  }
  let data;
  try { data = await response.json(); } catch (_) { data = { ok: false, error: t('badResponse') }; }
  if (!response.ok || data.ok === false) {
    const failure = new Error(data.error || t('generic'));
    failure.status = response.status;
    throw failure;
  }
  return data;
}

async function verifyRoomAlive() {
  if (state.verifyingRoom || !state.code) return;
  state.verifyingRoom = true;
  try {
    const data = await api(`/api/room/${state.code}`);
    onRoom(data.room);
  } catch (error) {
    if (error.status === 404) {
      toast(t('roomExpired'), 'error');
      exitToMenu(true);
    }
  } finally {
    state.verifyingRoom = false;
  }
}

function connectStream() {
  if (!state.code) return;
  if (state.config && state.config.realtime === false) {
    fallBackToPolling();
    return;
  }
  stopPolling();
  if (state.source) state.source.close();
  state.streamFailures = 0;
  state.streamReady = false;
  const params = new URLSearchParams();
  if (state.hostToken) params.set('hostToken', state.hostToken);
  if (state.playerToken) params.set('playerToken', state.playerToken);
  const url = `/api/room/${state.code}/events?${params.toString()}`;
  const source = new EventSource(url);
  state.source = source;
  source.onmessage = (event) => {
    state.streamReady = true;
    stopPolling();
    try {
      const payload = JSON.parse(event.data);
      if (payload.type === 'state') onRoom(payload.room);
    } catch (_) { /* ignore malformed frames */ }
  };
  source.onerror = () => {
    state.streamFailures += 1;
    setConnection(false, t('reconnecting'));
    if (state.streamFailures >= 2 && !state.streamReady) fallBackToPolling();
    if (state.streamFailures === 3) verifyRoomAlive();
  };
  source.onopen = () => {
    state.streamFailures = 0;
    setConnection(true, t('connected'));
  };
  // Some proxies and CDNs hold the event stream open without forwarding frames.
  // If nothing arrives shortly after connecting, switch to lightweight polling.
  clearTimeout(state.streamWatchdog);
  state.streamWatchdog = setTimeout(() => {
    if (!state.streamReady) fallBackToPolling();
  }, 3000);
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

async function pollRoomOnce() {
  if (!state.code) { stopPolling(); return; }
  try {
    const data = await api(`/api/room/${state.code}`);
    setConnection(true, t('connected'));
    onRoom(data.room);
  } catch (error) {
    setConnection(false, t('serverUnreachable'));
    if (error.status === 404) {
      toast(t('roomExpired'), 'error');
      exitToMenu(true);
    }
  }
}

function fallBackToPolling() {
  clearTimeout(state.streamWatchdog);
  if (state.source) { state.source.close(); state.source = null; }
  if (state.pollTimer || !state.code) return;
  pollRoomOnce();
  state.pollTimer = setInterval(pollRoomOnce, 1200);
}

/* ------------------------------------------------------------------------- */
/* Screen: create                                                            */
/* ------------------------------------------------------------------------- */
function updateSetupPreview() {
  const roomNameReady = $('#roomName').value.trim().length >= 2;
  const hostReady = !state.hostPlays || $('#hostName').value.trim().length >= 2;
  const ready = roomNameReady && hostReady;

  $('#setupRole').textContent = state.hostPlays ? t('setupHostPlays') : t('setupHostOnly');
  $('#setupPlayers').textContent = state.limit === 'unlimited' ? t('setupUnlimited') : t('setupPlayersCount', state.limit);
  $('#setupTime').textContent = t('setupTime');
  $('#setupReady').textContent = ready
    ? t('setupReady')
    : (!roomNameReady ? t('setupNeedRoom') : t('setupNeedHost'));
  $('#setupPreview').classList.toggle('is-ready', ready);
  const done = Number(roomNameReady) + (state.hostPlays ? Number(hostReady) : 0);
  const total = state.hostPlays ? 2 : 1;
  $('#setupMeterFill').style.width = `${Math.round((done / total) * 100)}%`;
}

/* ------------------------------------------------------------------------- */
/* Screen: lobby / QR                                                        */
/* ------------------------------------------------------------------------- */
function buildQr(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const margin = 3;
  const total = count + margin * 2;
  const modules = Array.from({ length: count }, (_, row) =>
    Array.from({ length: count }, (_, col) => qr.isDark(row, col)));
  let path = '';
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (modules[row][col]) path += `M${col + margin} ${row + margin}h1v1h-1z`;
    }
  }
  return {
    count, total, margin, modules, path,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="230" height="230" role="img" aria-label="${escapeHtml(t('qrAria'))}"><rect width="${total}" height="${total}" fill="#fff"/><path d="${path}" fill="#2a1f1c" shape-rendering="crispEdges"/></svg>`,
  };
}

function preferredBaseUrl() {
  if (state.shareUrl) return state.shareUrl;
  if (state.config.publicBaseUrl) return state.config.publicBaseUrl;
  const host = location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '';
  if (isLocal && Array.isArray(state.config.lanUrls) && state.config.lanUrls.length) {
    return state.config.lanUrls[0];
  }
  return location.origin;
}

function joinUrl() {
  const base = preferredBaseUrl().replace(/\/$/, '');
  return `${base}/?room=${state.code}`;
}

function renderQr() {
  const frame = $('#qrFrame');
  if (!state.code || !frame) return;
  const url = joinUrl();
  try {
    const qr = buildQr(url);
    frame.innerHTML = qr.svg;
    frame.dataset.payload = url;
  } catch (error) {
    frame.innerHTML = `<div class="qr-loading">${escapeHtml(t('qrFail', error.message))}</div>`;
  }
}

function renderLobby() {
  const room = state.room;
  if (!room) return;
  const players = room.players;
  const signature = JSON.stringify([
    room.code, room.name, room.maxPlayers, room.hostPlayerId || '',
    state.role, Boolean(state.playerToken), preferredBaseUrl(), state.lang,
    players.map((player) => [player.id, player.name]),
  ]);
  if (signature === state.lobbySignature) return;
  state.lobbySignature = signature;

  $('#lobbyRoomName').textContent = room.name;
  $('#lobbyCode').textContent = room.code;
  updateRoomPill();

  const list = $('#playerList');
  if (!players.length) {
    list.innerHTML = `<div class="player-empty">${escapeHtml(t('lobbyEmpty'))}</div>`;
  } else {
    list.innerHTML = players.map((player, index) => `
      <div class="player-row" style="animation-delay:${index * 60}ms">
        ${avatarHtml(player)}
        <span class="player-name">${escapeHtml(player.name)}</span>
        ${room.hostPlayerId === player.id ? `<span class="player-tag is-host">${escapeHtml(t('hostTag'))}</span>` : `<span class="player-tag">${escapeHtml(t('readyTag'))}</span>`}
      </div>
    `).join('');
  }
  $('#playerCount').textContent = t('playerCount', players.length, room.maxPlayers ?? '∞');

  const isHost = state.role === 'host';
  $('#lobbyControls').hidden = !isHost;
  $('#spectatorNote').hidden = isHost;
  const startBtn = $('#startBtn');
  startBtn.disabled = players.length < 1;
  if (players.length < 1) {
    $('#startNote').textContent = t('startLocked');
  } else {
    $('#startNote').textContent = t('startReady', players.length);
  }

  const input = $('#shareUrlInput');
  if (document.activeElement !== input) input.value = preferredBaseUrl();
  renderQr();
}

/* ------------------------------------------------------------------------- */
/* Screen: question                                                          */
/* ------------------------------------------------------------------------- */
function stopTimer() {
  if (state.timerId) clearInterval(state.timerId);
  state.timerId = null;
}

function formatClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function startTimer() {
  stopTimer();
  const room = state.room;
  if (!room || room.status !== 'playing') return;
  const total = Math.max(1, Number(room.durationSeconds) || 300) * 1000;
  const deadline = Number(room.deadline) * 1000;
  if (!Number.isFinite(deadline) || deadline <= 0) return;
  const ring = $('#timerProgress');
  const wrap = $('#quizTimer');
  const radius = ring ? ring.r.baseVal.value : 52;
  const circumference = 2 * Math.PI * radius;
  if (ring) {
    ring.style.strokeDasharray = `${circumference} ${circumference}`;
    ring.style.strokeDashoffset = '0';
  }

  const tick = () => {
    const remaining = Math.max(0, deadline - (Date.now() + state.clockOffset));
    const label = $('#timerText');
    if (label) {
      const next = formatClock(remaining);
      if (label.textContent !== next) {
        label.textContent = next;
        label.classList.remove('is-ticking');
        void label.offsetWidth;
        label.classList.add('is-ticking');
      }
    }
    if (ring) {
      const visible = circumference * Math.min(1, Math.max(0, remaining / total));
      ring.style.strokeDasharray = `${visible} ${circumference}`;
    }
    if (wrap) {
      wrap.classList.toggle('urgent', remaining <= 60000);
      wrap.classList.toggle('critical', remaining <= 15000);
    }
    if (remaining <= 0) {
      stopTimer();
      if (!state.expired) {
        state.expired = true;
        beep(300, 0.2, 'square');
        applyQuizLocks();
        setAnswerStatus();
        const submit = $('#submitAnswersBtn');
        if (submit) submit.disabled = true;
      }
    }
  };
  tick();
  if (deadline > Date.now() + state.clockOffset) state.timerId = setInterval(tick, 250);
}

function myPlayer() {
  if (!state.room) return null;
  const id = state.playerId || (state.role === 'host' ? state.room.hostPlayerId : null);
  if (!id) return null;
  return state.room.players.find((player) => player.id === id) || null;
}

function draftKey() {
  return `sida:draft:${state.code}:${state.playerId || 'guest'}`;
}

function saveDraft() {
  store.set(draftKey(), JSON.stringify(state.answers));
}

function loadDraft() {
  const room = state.room;
  if (!room || state.draftLoadedFor === room.code) return;
  state.draftLoadedFor = room.code;
  state.answers = {};
  const raw = store.get(draftKey());
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw);
    for (let index = 0; index < QUESTION_COUNT; index += 1) {
      const key = parsed?.[index] ?? parsed?.[String(index)];
      if (OPTION_LETTERS.includes(key)) state.answers[index] = key;
    }
  } catch (_) { /* ignore a broken draft */ }
}

function buildQuizSheet() {
  const sheet = $('#quizSheet');
  if (!sheet) return;
  sheet.innerHTML = QUESTIONS.map((question, index) => `
    <article class="quiz-question" data-question="${index}">
      <div class="quiz-question-media">
        <img src="${escapeHtml(question.image || '')}" alt="${escapeHtml(questionAlt(question))}" width="960" height="640" loading="lazy" decoding="async" />
        <span class="quiz-question-number">${String(index + 1).padStart(2, '0')}</span>
      </div>
      <div class="quiz-question-body">
        <div class="quiz-question-head">
          <div class="quiz-question-copy">
            <h3>${escapeHtml(questionTitle(question))}</h3>
            ${questionNote(question) ? `<p>${escapeHtml(questionNote(question))}</p>` : ''}
          </div>
          <span class="quiz-question-tag" data-tag="${index}">${escapeHtml(t('tagUnanswered'))}</span>
        </div>
        <div class="options-grid quiz-options">
          ${question.options.map((option, optionIndex) => `
            <button type="button" class="option" data-question="${index}" data-key="${option.key}">
              <span class="option-letter">${OPTION_LETTERS[optionIndex]}</span>
              <span class="option-text">${escapeHtml(optionText(option))}</span>
              <span class="option-check">${icon('check')}</span>
            </button>`).join('')}
        </div>
      </div>
    </article>`).join('');
}

function applyQuizLocks() {
  const locked = state.submitted || state.expired;
  $$('#quizSheet .option').forEach((option) => {
    const index = Number(option.dataset.question);
    option.classList.toggle('selected', state.answers[index] === option.dataset.key);
    option.disabled = locked;
  });
  $$('#quizSheet .quiz-question').forEach((card) => {
    const index = Number(card.dataset.question);
    const chosen = state.answers[index];
    const tag = card.querySelector('[data-tag]');
    card.classList.toggle('is-answered', Boolean(chosen));
    if (tag) tag.textContent = chosen ? t('tagChosen', chosen) : t('tagUnanswered');
  });
}

function renderHostProgress() {
  const room = state.room;
  const panel = $('#hostProgressPanel');
  if (!room || !panel) return;
  panel.hidden = state.role !== 'host';
  if (state.role !== 'host') return;
  const total = room.players.length;
  const completed = room.players.filter((player) => player.completed).length;
  const count = $('#answeredCount');
  if (count) count.textContent = t('answeredCount', completed, total);
  const meter = $('#answeredMeter');
  if (meter) meter.style.width = total ? `${(completed / total) * 100}%` : '0%';
  const list = $('#hostProgressList');
  if (!list) return;
  list.innerHTML = room.players.length
    ? room.players.map((player) => `
        <div class="host-progress-row">
          ${avatarHtml(player)}
          <span class="player-name">${escapeHtml(player.name)}${room.hostPlayerId === player.id ? ` <span class="host-chip">${escapeHtml(t('hostChip'))}</span>` : ''}</span>
          <span class="host-progress-state ${player.completed ? 'is-done' : ''}">${player.completed ? escapeHtml(t('hostDone')) : `${player.answeredCount ?? 0} / ${QUESTION_COUNT}`}</span>
        </div>`).join('')
    : `<div class="player-empty">${escapeHtml(t('hostPanelEmpty'))}</div>`;
}

function setAnswerStatus() {
  const room = state.room;
  const status = $('#answerStatus');
  if (!room || !status) return;
  const isHost = state.role === 'host';
  const plays = Boolean(state.playerToken);
  const hostOnly = isHost && !plays;
  const me = myPlayer();
  const answered = Object.keys(state.answers).length;

  if (hostOnly) {
    const completed = room.players.filter((player) => player.completed).length;
    status.className = 'answer-status';
    status.innerHTML = `${icon('users')} ${escapeHtml(t('statusHostOnly', completed, room.players.length))}`;
    return;
  }
  if (state.submitted || me?.completed) {
    status.className = 'answer-status success';
    status.innerHTML = `${icon('check-circle')} ${escapeHtml(t('statusSent'))}`;
  } else if (state.expired) {
    status.className = 'answer-status';
    status.innerHTML = `${icon('clock')} ${escapeHtml(t('statusExpired'))}`;
  } else if (answered >= QUESTION_COUNT) {
    status.className = 'answer-status success';
    status.innerHTML = `${icon('check-circle')} ${escapeHtml(t('statusAll'))}`;
  } else {
    status.className = 'answer-status';
    status.innerHTML = `${icon('info')} ${escapeHtml(t('statusProgress', answered, QUESTION_COUNT))}`;
  }
}

function renderQuestion() {
  const room = state.room;
  if (!room) return;

  loadDraft();
  const isHost = state.role === 'host';
  const plays = Boolean(state.playerToken);
  const hostOnly = isHost && !plays;
  const me = myPlayer();
  state.submitted = Boolean(me?.completed);
  state.expired = Boolean(room.deadline) && Number(room.deadline) * 1000 <= Date.now() + state.clockOffset;

  $('#qTotal').textContent = String(QUESTION_COUNT);
  $('#qRoomName').textContent = room.name;
  $('#qNumber').textContent = String(QUESTION_COUNT).padStart(2, '0');

  const sheet = $('#quizSheet');
  if (hostOnly) {
    if (sheet) sheet.hidden = true;
    $('#qBadge').textContent = t('hostOnlyBadge');
    $('#qTitle').textContent = t('hostOnlyTitle');
    $('#qNote').textContent = t('hostOnlyNote');
    const counterLabel = $('#qCounterLabel');
    if (counterLabel) counterLabel.textContent = t('counterDone');
    const completedPlayers = room.players.filter((player) => player.completed).length;
    $('#qIndex').textContent = String(completedPlayers);
    $('#qTotal').textContent = String(room.players.length || 0);
  } else {
    if (sheet) sheet.hidden = false;
    $('#qBadge').textContent = t('qBadge');
    $('#qTitle').textContent = t('qTitle');
    $('#qNote').textContent = t('qNote');
    const counterLabel = $('#qCounterLabel');
    if (counterLabel) counterLabel.textContent = t('counterAnswered');
    $('#qTotal').textContent = String(QUESTION_COUNT);
    if (state.quizBuiltFor !== room.code) {
      buildQuizSheet();
      state.quizBuiltFor = room.code;
    }
    applyQuizLocks();
    $('#qIndex').textContent = String(Object.keys(state.answers).length);
  }

  const answered = hostOnly ? 0 : Object.keys(state.answers).length;
  const completedPlayers = room.players.filter((player) => player.completed).length;
  const ratio = hostOnly
    ? (room.players.length ? completedPlayers / room.players.length : 0)
    : answered / QUESTION_COUNT;
  const progress = $('#qProgress');
  if (progress) progress.style.width = `${Math.round(ratio * 100)}%`;

  renderHostProgress();
  setAnswerStatus();

  const submit = $('#submitAnswersBtn');
  if (submit) {
    submit.hidden = hostOnly;
    submit.disabled = hostOnly || state.submitted || state.expired || answered < QUESTION_COUNT;
  }

  startTimer();
}

async function chooseAnswer(index, key) {
  if (state.submitted || state.expired) return;
  if (state.answers[index] === key) return;
  const previous = state.answers[index];
  state.answers[index] = key;
  saveDraft();
  beep(700, 0.05);
  applyQuizLocks();
  setAnswerStatus();
  const answered = Object.keys(state.answers).length;
  $('#qIndex').textContent = String(answered);
  const progress = $('#qProgress');
  if (progress) progress.style.width = `${Math.round((answered / QUESTION_COUNT) * 100)}%`;
  const submit = $('#submitAnswersBtn');
  if (submit) submit.disabled = answered < QUESTION_COUNT;
  try {
    await api(`/api/room/${state.code}/answer`, {
      method: 'POST',
      body: {
        token: state.playerToken || '',
        hostToken: state.role === 'host' ? state.hostToken : '',
        questionIndex: index,
        answer: key,
      },
    });
  } catch (error) {
    if (previous) state.answers[index] = previous;
    else delete state.answers[index];
    saveDraft();
    applyQuizLocks();
    setAnswerStatus();
    if (sessionLost(error)) return;
    if (error.status === 409) {
      state.expired = true;
      applyQuizLocks();
      setAnswerStatus();
    }
    toast(error.message, 'error');
  }
}

async function submitAllAnswers() {
  if (state.submitted || state.expired) return;
  if (Object.keys(state.answers).length < QUESTION_COUNT) {
    toast(t('submitFirst'), 'error');
    return;
  }
  const button = $('#submitAnswersBtn');
  if (button) button.disabled = true;
  try {
    await api(`/api/room/${state.code}/submit`, {
      method: 'POST',
      body: {
        token: state.playerToken || '',
        hostToken: state.role === 'host' ? state.hostToken : '',
      },
    });
    state.submitted = true;
    store.remove(draftKey());
    applyQuizLocks();
    setAnswerStatus();
    if (button) button.disabled = true;
    beep(820, 0.1);
    toast(t('sentToast'), 'success');
  } catch (error) {
    if (sessionLost(error)) return;
    toast(error.message, 'error');
    if (button) button.disabled = Object.keys(state.answers).length < QUESTION_COUNT;
    if (error.status === 409) renderQuestion();
  }
}

/* ------------------------------------------------------------------------- */
/* Screen: final                                                             */
/* ------------------------------------------------------------------------- */
function animateFinalCounts() {
  const token = ++state.countToken;
  const nodes = $$('#finalStats [data-count]');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  nodes.forEach((node, i) => {
    const target = Number(node.dataset.count);
    const suffix = node.dataset.suffix || '';
    if (reduced || !Number.isFinite(target)) {
      node.textContent = `${target || 0}${suffix}`;
      return;
    }
    const start = performance.now() + i * 90;
    const step = (now) => {
      if (token !== state.countToken) return;
      const t = Math.min(1, Math.max(0, (now - start) / 700));
      const eased = 1 - Math.pow(1 - t, 3);
      node.textContent = `${Math.round(target * eased)}${suffix}`;
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

function renderFinal() {
  stopTimer();
  const room = state.room;
  $('#finalRoomName').textContent = room.name;
  updateRoomPill();
  const sorted = [...room.players].sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
  const top = sorted.slice(0, 3);
  const order = [1, 0, 2].filter((i) => i < top.length);
  const podiumClasses = ['first', 'second', 'third'];
  const totalCorrect = sorted.reduce((sum, player) => sum + player.score, 0);
  const accuracy = sorted.length ? Math.round((totalCorrect / (sorted.length * QUESTION_COUNT)) * 100) : 0;

  $('#finalStats').innerHTML = [
    { count: sorted.length, suffix: '', label: t('finalPlayers', sorted.length) },
    { count: QUESTION_COUNT, suffix: '', label: t('finalQuestions') },
    { count: top[0]?.score ?? 0, suffix: t('ofTotal', QUESTION_COUNT), label: t('finalTop') },
    { count: accuracy, suffix: '%', label: t('finalAccuracy') },
  ].map((item) => `
    <div class="final-stat">
      <strong data-count="${item.count}" data-suffix="${item.suffix}">0${item.suffix}</strong>
      <span>${item.label}</span>
    </div>`).join('');
  animateFinalCounts();

  $('#podium').innerHTML = order.map((position, slot) => {
    const player = top[position];
    const medal = [icon('trophy'), icon('medal'), icon('award')][position];
    const isHostPlayer = room.hostPlayerId === player.id;
    return `
      <div class="podium-card ${podiumClasses[position]}" style="animation-delay:${slot * 140}ms">
        <span class="podium-glow" aria-hidden="true"></span>
        ${position === 0 ? '<span class="crown-rays" aria-hidden="true"></span>' : ''}
        <div class="podium-medal">${medal}</div>
        ${avatarHtml(player, 'podium-avatar')}
        <div class="podium-rank">${escapeHtml(t('podiumRank', position + 1))}</div>
        <div class="podium-name">${escapeHtml(player.name)}${isHostPlayer ? ` <span class="host-chip">${escapeHtml(t('hostChip'))}</span>` : ''}</div>
        <div class="podium-title">${TITLES[state.lang][position]}</div>
        <div class="podium-bar"><span style="width:${(player.score / QUESTION_COUNT) * 100}%"></span></div>
        <div class="podium-score">${player.score}<small>${escapeHtml(t('ofTotal', QUESTION_COUNT))}</small></div>
      </div>`;
  }).join('') || `<div class="player-empty">${escapeHtml(t('noPodium'))}</div>`;

  const rest = sorted.slice(3);
  $('#restList').innerHTML = rest.length
    ? rest.map((player, i) => `
        <div class="rest-row" style="animation-delay:${i * 60}ms">
          <span class="rank">#${i + 4}</span>
          ${avatarHtml(player)}
          <span class="name">${escapeHtml(player.name)}</span>
          <span class="rest-bar"><span style="width:${(player.score / QUESTION_COUNT) * 100}%"></span></span>
          <span class="pts">${escapeHtml(t('points', player.score))}</span>
        </div>`).join('')
    : `<div class="player-empty">${escapeHtml(t('noRest'))}</div>`;

  renderReview();

  $('#newRoomBtn').hidden = state.role !== 'host';
  confetti(70);
  chord();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function renderReview() {
  const room = state.room;
  const list = $('#reviewList');
  if (!room || !list) return;
  const correctKeys = room.correctKeys || [];
  const me = myPlayer();
  const myAnswers = me?.answers || {};
  list.innerHTML = QUESTIONS.map((question, index) => {
    const correct = correctKeys[index] || [];
    const mine = myAnswers[index] ?? myAnswers[String(index)] ?? null;
    const isCorrect = Boolean(mine) && correct.includes(mine);
    const stateClass = !mine ? 'is-empty' : (isCorrect ? 'is-correct' : 'is-wrong');
    const correctText = correct
      .map((key) => `${key}) ${escapeHtml(optionText(question.options.find((option) => option.key === key) || { text: '' }))}`)
      .join(' — ');
    const mineText = !mine
      ? escapeHtml(t('reviewEmpty'))
      : (isCorrect ? `${icon('check')} ${escapeHtml(t('reviewCorrect'))}` : `${icon('x')} ${escapeHtml(t('reviewWrong', mine))}`);
    return `
      <div class="review-row ${stateClass}">
        <span class="review-num">${String(index + 1).padStart(2, '0')}</span>
        <div class="review-copy">
          <strong>${escapeHtml(questionTitle(question))}</strong>
          <span class="review-answer">${correctText}</span>
        </div>
        <span class="review-state">${mineText}</span>
      </div>`;
  }).join('');
}

function resultText() {
  const room = state.room;
  if (!room) return '';
  const sorted = [...room.players].sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
  const lines = sorted.map((player, i) => t('resultLine', i + 1, player.name, player.score, QUESTION_COUNT));
  return [t('resultTitle', room.name), ...lines].join('\n');
}

/* ------------------------------------------------------------------------- */
/* Routing                                                                   */
/* ------------------------------------------------------------------------- */
function onRoom(room) {
  const previousStatus = state.room?.status;
  state.room = room;
  state.clockOffset = room.serverNow * 1000 - Date.now();
  if (room.lang && room.lang !== state.lang) applyLanguage(room.lang, { persist: false });
  updateRoomPill();

  if (room.status === 'finished') {
    showScreen('final');
    if (previousStatus !== 'finished') renderFinal();
    return;
  }
  if (room.status === 'playing') {
    showScreen('question');
    renderQuestion();
    return;
  }
  showScreen('lobby');
  renderLobby();
}

/* ------------------------------------------------------------------------- */
/* Session lifecycle                                                         */
/* ------------------------------------------------------------------------- */
function storeSession(code) {
  state.code = code;
  store.set('sida:lastCode', code);
  if (state.role === 'host') store.set(`sida:host:${code}`, state.hostToken);
  if (state.role === 'player' && state.playerToken) {
    store.set(`sida:player:${code}`, state.playerToken);
    store.set(`sida:pid:${code}`, state.playerId);
  }
  connectStream();
}

function exitToMenu(force = false) {
  if (!force && state.room && state.room.status !== 'finished' && state.room.players.length) {
    const leave = window.confirm(t('leaveConfirm'));
    if (!leave) return false;
  }
  stopTimer();
  stopPolling();
  clearTimeout(state.streamWatchdog);
  if (state.source) { state.source.close(); state.source = null; }
  const code = state.code;
  if (code) {
    store.remove(`sida:host:${code}`);
    store.remove(`sida:player:${code}`);
    store.remove(`sida:pid:${code}`);
  }
  state.role = null;
  state.lobbySignature = '';
  state.room = null;
  state.code = null;
  state.hostToken = null;
  state.playerToken = null;
  state.playerId = null;
  state.answers = {};
  state.draftLoadedFor = null;
  state.quizBuiltFor = null;
  state.submitted = false;
  state.renderedQuestion = -1;
  state.expired = false;
  state.streamFailures = 0;
  store.remove('sida:lastCode');
  $('#joinCode').value = '';
  $('#joinPreview').hidden = true;
  showScreen('menu');
  return true;
}

async function restoreSession() {
  const code = store.get('sida:lastCode');
  if (!code || !/^[A-Z0-9]{6}$/.test(code)) return false;
  const hostToken = store.get(`sida:host:${code}`);
  const playerToken = store.get(`sida:player:${code}`);
  if (!hostToken && !playerToken) return false;
  const clearSession = () => {
    store.remove('sida:lastCode');
    store.remove(`sida:host:${code}`);
    store.remove(`sida:player:${code}`);
    store.remove(`sida:pid:${code}`);
  };
  try {
    const data = await api(`/api/room/${code}`);
    const playerId = store.get(`sida:pid:${code}`);
    if (hostToken) {
      state.role = 'host';
      state.hostToken = hostToken;
      if (data.room.hostPlayerId) state.playerId = data.room.hostPlayerId;
      if (playerToken && playerId && playerId === data.room.hostPlayerId && data.room.players.some((p) => p.id === playerId)) {
        state.playerToken = playerToken;
        state.playerId = playerId;
      }
    } else {
      const player = data.room.players.find((p) => p.id === playerId);
      if (!player) {
        const failure = new Error(t('sessionEnded'));
        failure.status = 403;
        throw failure;
      }
      state.role = 'player';
      state.playerToken = playerToken;
      state.playerId = playerId;
    }
    state.code = code;
    connectStream();
    onRoom(data.room);
    return true;
  } catch (error) {
    if (error.status === 404 || error.status === 403) {
      clearSession();
      if (error.status === 404) toast(t('restoreExpired'), 'error');
    }
    return false;
  }
}

/* ------------------------------------------------------------------------- */
/* Event wiring                                                              */
/* ------------------------------------------------------------------------- */
$('#hostBtn').addEventListener('click', () => { beep(620, 0.07); showScreen('create'); });
$('#openJoinBtn').addEventListener('click', () => { beep(560, 0.07); showScreen('join'); });
$('#footerHostBtn').addEventListener('click', () => { beep(620, 0.07); showScreen('create'); });
$('#footerJoinBtn').addEventListener('click', () => { beep(560, 0.07); showScreen('join'); });
$('#brandHome').addEventListener('click', () => exitToMenu());
$('#brandHome').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); exitToMenu(); }
});
$('#exitBtn').addEventListener('click', () => exitToMenu());

$('#soundBtn').addEventListener('click', () => {
  state.sound = !state.sound;
  store.set('sida:sound', state.sound ? 'on' : 'off');
  renderSoundIcon();
  if (state.sound) beep(700, 0.08);
  toast(state.sound ? t('soundOn') : t('soundOff'));
});

$('#createBack').addEventListener('click', () => showScreen('menu'));
$('#joinBack').addEventListener('click', () => showScreen('menu'));

$('#limitChips').addEventListener('click', (event) => {
  const chip = event.target.closest('.chip');
  if (!chip) return;
  state.limit = chip.dataset.value;
  $$('#limitChips .chip').forEach((node) => node.classList.toggle('selected', node === chip));
  updateSetupPreview();
  beep(540, 0.05);
});

$('#hostMode').addEventListener('click', (event) => {
  const card = event.target.closest('.mode-card');
  if (!card) return;
  state.hostPlays = card.dataset.hostPlays === 'yes';
  $$('#hostMode .mode-card').forEach((node) => node.classList.toggle('selected', node === card));
  $('#hostNameField').hidden = !state.hostPlays;
  updateSetupPreview();
  if (state.hostPlays) $('#hostName').focus();
  beep(560, 0.05);
});

$('#roomName').addEventListener('input', updateSetupPreview);
$('#hostName').addEventListener('input', updateSetupPreview);

$('#createBtn').addEventListener('click', async () => {
  const name = $('#roomName').value.trim();
  if (name.length < 2) { toast(t('needRoomName'), 'error'); $('#roomName').focus(); return; }
  const hostName = state.hostPlays ? ($('#hostName').value.trim() || t('guestHost')) : '';
  if (state.hostPlays && hostName.length < 2) { toast(t('needHostName'), 'error'); $('#hostName').focus(); return; }
  const button = $('#createBtn');
  button.disabled = true;
  try {
    const data = await api('/api/room', {
      method: 'POST',
      body: {
        name,
        maxPlayers: state.limit,
        hostPlays: state.hostPlays,
        hostName,
        lang: state.lang,
      },
    });
    state.role = 'host';
    state.hostToken = data.hostToken;
    state.playerToken = data.token || null;
    state.playerId = data.playerId || null;
    state.renderedQuestion = -1;
    state.answers = {};
    state.draftLoadedFor = null;
    state.quizBuiltFor = null;
    state.submitted = false;
    storeSession(data.code);
    onRoom(data.room);
    beep(760, 0.1);
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
});

let previewTimer = null;
async function refreshJoinPreview() {
  const code = $('#joinCode').value.trim().toUpperCase();
  const preview = $('#joinPreview');
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    preview.hidden = true;
    preview.classList.remove('is-error');
    return;
  }
  try {
    const data = await api(`/api/room/${code}`);
    if ($('#joinCode').value.trim().toUpperCase() !== code) return;
    preview.hidden = false;
    const status = data.room.status;
    const label = {
      lobby: t('previewWaiting'),
      playing: t('previewPlaying'),
      revealed: t('previewPlaying'),
      finished: t('previewFinished'),
    }[status] || t('previewUnavailable');
    const joinable = status === 'lobby';
    preview.classList.toggle('is-error', !joinable);
    preview.innerHTML = joinable
      ? `${icon('check-circle')} ${escapeHtml(t('previewJoinable', data.room.name, label, data.room.players.length))}`
      : `${icon('alert')} ${escapeHtml(t('previewBlocked', data.room.name, label))}`;
  } catch (error) {
    if ($('#joinCode').value.trim().toUpperCase() !== code) return;
    preview.hidden = false;
    preview.classList.add('is-error');
    preview.innerHTML = error.status === 404
      ? `${icon('alert')} ${escapeHtml(t('previewNotFound'))}`
      : `${icon('alert')} ${escapeHtml(t('previewError'))}`;
  }
}

$('#joinCode').addEventListener('input', () => {
  $('#joinCode').value = $('#joinCode').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  clearTimeout(previewTimer);
  previewTimer = setTimeout(refreshJoinPreview, 260);
});

$('#joinBtn').addEventListener('click', async () => {
  const code = $('#joinCode').value.trim().toUpperCase();
  const name = $('#joinName').value.trim();
  if (!/^[A-Z0-9]{6}$/.test(code)) { toast(t('needCode'), 'error'); return; }
  if (name.length < 2) { toast(t('needName'), 'error'); $('#joinName').focus(); return; }
  const button = $('#joinBtn');
  button.disabled = true;
  try {
    const data = await api(`/api/room/${code}/join`, { method: 'POST', body: { name } });
    state.role = 'player';
    state.playerToken = data.token;
    state.playerId = data.playerId;
    state.renderedQuestion = -1;
    state.answers = {};
    state.draftLoadedFor = null;
    state.quizBuiltFor = null;
    state.submitted = false;
    storeSession(code);
    onRoom(data.room);
    beep(720, 0.1);
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
});

['#joinCode', '#joinName'].forEach((selector) => {
  $(selector).addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      $('#joinBtn').click();
    }
  });
});

$('#startBtn').addEventListener('click', async () => {
  const button = $('#startBtn');
  if (button.disabled) return;
  button.disabled = true;
  try {
    await api(`/api/room/${state.code}/start`, { method: 'POST', body: { hostToken: state.hostToken } });
    chord();
  } catch (error) {
    if (sessionLost(error)) return;
    toast(error.message, 'error');
    if (state.room?.status === 'lobby') button.disabled = false;
  }
});

$('#quizSheet').addEventListener('click', (event) => {
  const option = event.target.closest('.option');
  if (!option || option.disabled) return;
  chooseAnswer(Number(option.dataset.question), option.dataset.key);
});

$('#submitAnswersBtn').addEventListener('click', submitAllAnswers);

$('#copyCodeBtn').addEventListener('click', () => copyText(state.code, t('copyCodeLabel')));
$('#copyLinkBtn').addEventListener('click', () => copyText(joinUrl(), t('copyLinkLabel')));

$('#downloadQrBtn').addEventListener('click', () => {
  try {
    const qr = buildQr(joinUrl());
    const scale = 8;
    const canvas = document.createElement('canvas');
    canvas.width = (qr.total + 4) * scale;
    canvas.height = (qr.total + 4) * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#2a1f1c';
    for (let row = 0; row < qr.count; row += 1) {
      for (let col = 0; col < qr.count; col += 1) {
        if (qr.modules[row][col]) {
          ctx.fillRect((col + qr.margin) * scale, (row + qr.margin) * scale, scale, scale);
        }
      }
    }
    const link = document.createElement('a');
    link.href = canvas.toDataURL('image/png');
    link.download = `sida-quiz-${state.code}.png`;
    link.click();
    toast(t('qrDownloaded'), 'success');
  } catch (error) { toast(error.message, 'error'); }
});

$('#shareUrlInput').addEventListener('change', (event) => {
  let value = event.target.value.trim();
  if (!value) {
    state.shareUrl = '';
    store.remove('sida:shareUrl');
    renderLobby();
    toast(t('shareReset'), 'success');
    return;
  }
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  try {
    const parsed = new URL(value);
    if (!/^https?:$/.test(parsed.protocol)) throw new Error('bad protocol');
    state.shareUrl = `${parsed.origin}${parsed.pathname.replace(/\/$/, '')}`;
  } catch (_) {
    toast(t('invalidUrl'), 'error');
    event.target.value = preferredBaseUrl();
    return;
  }
  store.set('sida:shareUrl', state.shareUrl);
  event.target.value = state.shareUrl;
  renderQr();
  toast(t('shareUpdated'), 'success');
});

$('#finalHomeBtn').addEventListener('click', () => exitToMenu());
$('#newRoomBtn').addEventListener('click', () => { if (exitToMenu()) showScreen('create'); });
$('#copyResultBtn').addEventListener('click', () => copyText(resultText(), t('copyResultLabel')));

/* Keyboard: Escape returns to the menu. */
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.renderedScreen && state.renderedScreen !== 'menu') exitToMenu();
});

/* Recover cleanly after sleep, tab switches, or a dropped Wi-Fi connection. */
window.addEventListener('online', () => {
  setConnection(true, t('connected'));
  if (state.code) connectStream();
});
window.addEventListener('offline', () => setConnection(false, t('noServer')));
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !state.code) return;
  api(`/api/room/${state.code}`)
    .then((data) => onRoom(data.room))
    .catch((error) => { if (error.status === 404) sessionLost(error); });
});

/* ------------------------------------------------------------------------- */
/* Ambient details                                                            */
/* ------------------------------------------------------------------------- */
const FACTS = {
  ar: [
    'العلاج المضاد للفيروسات يحمي المناعة ويمنع انتقال الفيروس للآخرين.',
    'لا ينتقل الفيروس بالمصافحة أو العناق أو مشاركة الطعام.',
    'الفحص المبكر يساعد على بدء العلاج في الوقت المناسب.',
    'الشريط الأحمر رمز عالمي للتضامن مع المصابين.',
  ],
  fr: [LANG_FR.fact1, LANG_FR.fact2, LANG_FR.fact3, LANG_FR.fact4],
};

function factList() {
  return FACTS[state.lang] || FACTS.ar;
}

function renderFact(index, force) {
  const text = $('#factText');
  const dots = $('#factDots');
  if (!text) return;
  const list = factList();
  const safeIndex = ((index % list.length) + list.length) % list.length;
  state.factIndex = safeIndex;
  if (dots && force) dots.innerHTML = list.map((_, i) => `<span class="${i === safeIndex ? 'is-active' : ''}"></span>`).join('');
  text.classList.remove('is-changing');
  void text.offsetWidth;
  text.textContent = list[safeIndex];
  text.classList.add('is-changing');
  if (dots) $$('#factDots span').forEach((dot, i) => dot.classList.toggle('is-active', i === safeIndex));
}

function initFactTicker() {
  const text = $('#factText');
  if (!text) return;
  state.factIndex = 0;
  renderFact(0, true);
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  setInterval(() => {
    renderFact((state.factIndex || 0) + 1);
  }, 4800);
}

/* ------------------------------------------------------------------------- */
/* Boot                                                                      */
/* ------------------------------------------------------------------------- */
async function boot() {
  initLanguage();
  renderSoundIcon();
  initFactTicker();
  updateSetupPreview();
  $$('#limitChips .chip').forEach((chip) => chip.classList.toggle('selected', chip.dataset.value === state.limit));
  try {
    state.config = await api('/api/config');
    setConnection(true, t('connected'));
  } catch (_) {
    setConnection(false, t('noServer'));
    toast(t('bootError'), 'error');
  }

  const params = new URLSearchParams(location.search);
  const invitedCode = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^[A-Z0-9]{6}$/.test(invitedCode)) {
    $('#joinCode').value = invitedCode;
    showScreen('join');
    refreshJoinPreview();
    if (store.get('sida:lastCode') !== invitedCode) return;
  }
  await restoreSession();
}

boot();
