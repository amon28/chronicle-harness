// The words that show a mood in the languages replies are most often written in (decision 613), beside English in
// rpmoods.js. Short on purpose: only words that hardly mean anything else. A word stands for its beginning ("sorri" for
// sorriso, sorrindo); Japanese, Chinese and Korean ones are found anywhere. Pure.

export const MOOD_CUES = {
  es: {
    happy: ['sonríe', 'sonrió', 'sonrie', 'sonris', 'ríe', 'risa', 'risue', 'carcajad', 'alegr', 'feliz', 'contenta', 'contento'],
    sad: ['lágrima', 'llora', 'solloz', 'triste', 'suspir', 'apenad'],
    angry: ['gruñ', 'furios', 'enfad', 'enoja', 'enojo', 'rabia', 'frunce el ceño', 'aprieta los puños'],
    surprised: ['sorprend', 'sorpres', 'asombr', 'boquiabiert', 'atónit'],
    embarrassed: ['sonroj', 'ruboriz', 'avergonz', 'vergüenza', 'tartamude', 'tímid', 'desvía la mirada', 'aparta la mirada'],
    scared: ['tiembl', 'tembl', 'asust', 'miedo', 'aterr', 'temeros', 'nervios', 'pánico'],
    thinking: ['pensativ', 'reflexion', 'medita', 'se pregunta', 'ladea la cabeza', 'inclina la cabeza'],
  },
  pt: {
    happy: ['sorri', 'riso', 'risada', 'gargalh', 'alegr', 'feliz', 'contente'],
    sad: ['lágrima', 'chora', 'soluç', 'triste', 'suspir'],
    angry: ['furios', 'raiva', 'irritad', 'rosna', 'zangad', 'cerra os punhos', 'franze a testa'],
    surprised: ['surpres', 'surpreend', 'espant', 'arregala os olhos', 'boquiabert', 'chocad'],
    embarrassed: ['corada', 'corado', 'enrubesc', 'envergonh', 'vergonha', 'tímid', 'gagueja', 'desvia o olhar'],
    scared: ['treme', 'trêmul', 'assust', 'medo', 'apavor', 'aterroriz', 'nervos', 'pânico'],
    thinking: ['pensativ', 'reflet', 'pondera', 'se pergunta', 'inclina a cabeça'],
  },
  fr: {
    happy: ['sourire', 'sourit', 'souriant', 'rire', 'glousse', 'joyeu', 'heureux', 'ravie'],
    sad: ['larme', 'pleur', 'sanglot', 'triste', 'soupir', 'chagrin'],
    angry: ['furieu', 'colère', 'grogne', 'énerv', 'serre les poings', 'fronce les sourcils', 'fusille du regard'],
    surprised: ['surpris', 'étonn', 'stupéf', 'écarquill', 'bouche bée', 'sursaut'],
    embarrassed: ['rougit', 'rougiss', 'gêné', 'embarrass', 'timide', 'bégaie', 'bafouill', 'détourne le regard', 'honte'],
    scared: ['trembl', 'peur', 'effray', 'terrifi', 'apeur', 'frisson', 'panique', 'nerveu'],
    thinking: ['pensif', 'pensive', 'réfléchi', 'songeu', 'se demande', 'penche la tête'],
  },
  de: {
    happy: ['lächel', 'lacht', 'lachen', 'grins', 'kicher', 'strahlt', 'freud', 'freut', 'fröhlich', 'glücklich'],
    sad: ['träne', 'weint', 'weinen', 'schluchz', 'traurig', 'seufz'],
    angry: ['wütend', 'zornig', 'knurr', 'faucht', 'verärgert', 'ballt die fäuste', 'ballt die hände'],
    surprised: ['überrasch', 'erstaun', 'verblüff', 'schockiert', 'reißt die augen auf'],
    embarrassed: ['errötet', 'erröten', 'verlegen', 'schüchtern', 'stotter', 'stammel', 'beschämt', 'wird rot', 'schaut weg'],
    scared: ['zitter', 'angst', 'ängst', 'verängst', 'erschr', 'panik', 'nervös'],
    thinking: ['nachdenk', 'überlegt', 'grübel', 'denkt nach', 'fragt sich', 'legt den kopf schief'],
  },
  it: {
    happy: ['sorrid', 'sorriso', 'risata', 'ride', 'ridacch', 'felic', 'allegr', 'gioia', 'gioios', 'contenta', 'contento'],
    sad: ['lacrim', 'piang', 'pianto', 'singhiozz', 'triste', 'sospir'],
    angry: ['furios', 'arrabbi', 'rabbia', 'ringhi', 'irritat', 'stringe i pugni', 'aggrotta'],
    surprised: ['sorpres', 'stupit', 'stupefatt', 'sbalord', 'sgrana gli occhi', 'a bocca aperta'],
    embarrassed: ['arross', 'imbarazz', 'timid', 'balbett', 'vergogn', 'distoglie lo sguardo'],
    scared: ['trema', 'paura', 'spavent', 'impaurit', 'terrorizz', 'nervos', 'panico'],
    thinking: ['pensieros', 'riflett', 'pondera', 'si chiede', 'inclina la testa'],
  },
  ru: {
    happy: ['улыб', 'смеё', 'смеет', 'засмея', 'рассмея', 'хихик', 'радост', 'счастлив', 'весел', 'ухмыл'],
    sad: ['слез', 'слёз', 'плач', 'плак', 'рыда', 'груст', 'печал', 'вздых', 'всхлип'],
    angry: ['злит', 'злобн', 'злост', 'сердит', 'гнев', 'рычит', 'рявк', 'ярост', 'раздраж', 'сжимает кулаки'],
    surprised: ['удивл', 'изумл', 'ахает', 'ахнул', 'поражен', 'поражён', 'потрясен', 'потрясён'],
    embarrassed: ['красне', 'покрасне', 'смущ', 'смути', 'засмущ', 'стесн', 'заика', 'отводит взгляд'],
    scared: ['дрож', 'боится', 'страх', 'испуг', 'напуган', 'ужас', 'паник', 'нервн', 'вздрагива'],
    thinking: ['задумч', 'задумал', 'размышл', 'раздумы', 'наклоняет голову'],
  },
  ja: {
    happy: ['微笑', '笑顔', '笑った', '笑って', '笑い', 'にっこり', 'くすくす', '嬉し', 'うれし', '楽しそう'],
    sad: ['涙', '泣い', '泣き', '悲し', 'ため息', 'しょんぼり'],
    angry: ['怒っ', '怒り', '怒鳴', '睨', 'にらみ', '苛立', '舌打ち'],
    surprised: ['驚', 'びっくり', '目を見開', '目を丸く', '息を呑'],
    embarrassed: ['頬を染', '赤面', '顔を赤', '恥ずかし', '照れ', '目を逸ら', 'もじもじ'],
    scared: ['震え', '怯え', 'おびえ', '怖', '恐怖', '青ざめ'],
    thinking: ['考え込', '首を傾げ', '首をかしげ', '悩', 'うーん', '顎に手'],
  },
  zh: {
    happy: ['微笑', '笑着', '笑著', '笑了', '笑容', '大笑', '开心', '開心', '高兴', '高興', '咯咯'],
    sad: ['眼泪', '眼淚', '泪水', '淚水', '哭', '抽泣', '悲伤', '悲傷', '难过', '難過', '叹气', '嘆氣', '叹了口气', '嘆了口氣'],
    angry: ['愤怒', '憤怒', '怒视', '怒視', '瞪', '生气', '生氣', '咬牙', '握紧拳', '握緊拳'],
    surprised: ['惊讶', '驚訝', '吃惊', '吃驚', '睁大', '睜大', '震惊', '震驚', '愣住'],
    embarrassed: ['脸红', '臉紅', '泛红', '泛紅', '害羞', '羞涩', '羞澀', '结巴', '結巴', '移开视线', '移開視線'],
    scared: ['颤抖', '顫抖', '发抖', '發抖', '害怕', '恐惧', '恐懼', '惊恐', '驚恐', '紧张', '緊張'],
    thinking: ['沉思', '思考', '思索', '若有所思', '歪着头', '歪著頭', '歪头', '托着下巴'],
  },
  ko: {
    happy: ['미소', '웃으', '웃었', '웃는', '웃음', '기쁘', '기뻐', '행복', '즐거', '키득'],
    sad: ['눈물', '울먹', '흐느', '슬프', '슬픈', '슬픔', '한숨', '훌쩍'],
    angry: ['화가 나', '화가 난', '화를 내', '화난', '노려', '분노', '짜증', '이를 악', '으르렁'],
    surprised: ['놀라', '놀란', '깜짝', '눈을 크게', '충격', '휘둥그'],
    embarrassed: ['얼굴을 붉', '볼이 빨', '얼굴이 빨', '부끄러', '수줍', '쑥스러', '시선을 피', '말을 더듬'],
    scared: ['떨며', '떨리', '두려', '무서', '겁에', '겁먹', '공포', '긴장'],
    thinking: ['생각에 잠', '곰곰', '고민', '갸웃', '갸우뚱', '턱을 괴'],
  },
  id: {
    happy: ['tersenyum', 'senyum', 'tertawa', 'terkekeh', 'gembira', 'bahagia', 'senang', 'ceria', 'riang'],
    sad: ['air mata', 'menangis', 'terisak', 'sedih', 'menghela napas', 'murung'],
    angry: ['marah', 'geram', 'melotot', 'membentak', 'menggeram', 'kesal', 'mengepal'],
    surprised: ['terkejut', 'kaget', 'terperanjat', 'terbelalak', 'tercengang', 'terkesiap'],
    embarrassed: ['tersipu', 'memerah', 'malu', 'tergagap', 'memalingkan wajah', 'salah tingkah'],
    scared: ['gemetar', 'takut', 'ketakutan', 'panik', 'menggigil', 'ngeri', 'cemas'],
    thinking: ['berpikir', 'merenung', 'termenung', 'memiringkan kepala', 'bertanya-tanya'],
  },
  tl: {
    happy: ['ngumiti', 'nakangiti', 'ngiti', 'tumawa', 'natatawa', 'humagikhik', 'masaya', 'natuwa', 'natutuwa'],
    sad: ['luha', 'umiyak', 'umiiyak', 'humikbi', 'malungkot', 'lungkot', 'nalulungkot', 'bumuntong', 'napabuntong'],
    angry: ['galit', 'nagalit', 'sumigaw', 'nakasimangot', 'naiinis', 'nainis', 'matalim na tingin'],
    surprised: ['nagulat', 'gulat', 'napasinghap', 'nanlaki', 'nabigla'],
    embarrassed: ['namula', 'namumula', 'nahihiya', 'nahiya', 'nautal', 'umiwas ng tingin'],
    scared: ['nanginig', 'nanginginig', 'takot', 'natakot', 'natatakot', 'kinakabahan', 'kinabahan'],
    thinking: ['nag-isip', 'nag-iisip', 'napaisip', 'nagtataka'],
  },
};
/** "not" just before a word, in each language: the word does not count then. */
export const MOOD_NOT = {
  es: /(?<!\p{L})(?:no|sin|nunca|ni|deja de)\s+(?:\p{L}+\s+)?$/u,
  pt: /(?<!\p{L})(?:não|sem|nunca|nem|para de)\s+(?:\p{L}+\s+)?$/u,
  fr: /(?<!\p{L})(?:pas|sans|jamais|ne|cesse de)\s+(?:\p{L}+\s+)?$/u,
  de: /(?<!\p{L})(?:nicht|ohne|nie|keine?n?|kein)\s+(?:\p{L}+\s+)?$/u,
  it: /(?<!\p{L})(?:non|senza|mai|smette di)\s+(?:\p{L}+\s+)?$/u,
  ru: /(?<!\p{L})(?:не|без|никогда)\s+(?:\p{L}+\s+)?$/u,
  id: /(?<!\p{L})(?:tidak|tanpa|bukan|jangan|berhenti)\s+(?:\p{L}+\s+)?$/u,
  tl: /(?<!\p{L})(?:hindi|walang|huwag)\s+(?:\p{L}+\s+)?$/u,
  zh: /(?:不|没有?|沒有?|别|別)$/u,
  ko: /(?:^|\s)안\s$/u,
};

const LITTLE = {
  en: 'the and you she he her his is with to of in it that at your my for on but',
  es: 'el los las una y está con su pero del tu muy mi es en se por',
  pt: 'o os uma e não está com seu sua mas você ela ele do da em um',
  fr: 'le les une et est avec son sa mais tu elle il dans vous des du je un ses',
  de: 'der die das und ist nicht mit sie er ihr ein eine du ich zu sich dem den',
  it: 'il gli una e è con suo sua ma lei lui di che non un sei della si le',
  id: 'yang dan di dengan tidak ini itu dia aku kamu ke untuk sambil lalu',
  tl: 'ang ng sa mga na niya siya ako ka ko mo ay at hindi kanyang',
};
const LITTLE_OF = new Map();
for (const [l, ws] of Object.entries(LITTLE)) for (const w of ws.split(' ')) LITTLE_OF.set(w, [...(LITTLE_OF.get(w) || []), l]);

/** The language a text is in, as far as this file knows it: by its letters, else by its little words. 'en' when unsure. */
export function cueLang(text) {
  const t = String(text || '').toLowerCase();
  const letters = (t.match(/\p{L}/gu) || []).length || 1;
  const share = (re) => (t.match(re) || []).length / letters;
  const kana = share(/[\u3040-\u30ff]/g);
  const han = share(/[\u4e00-\u9fff]/g);
  if (kana + han > 0.3) return kana > 0.1 ? 'ja' : 'zh';
  if (share(/[\uac00-\ud7af]/g) > 0.3) return 'ko';
  if (share(/[\u0400-\u04ff]/g) > 0.3) return 'ru';
  const n = {};
  for (const w of t.match(/\p{L}+/gu) || []) for (const l of LITTLE_OF.get(w) || []) n[l] = (n[l] || 0) + 1;
  const [best, most] = Object.entries(n).sort((a, b) => b[1] - a[1])[0] || ['en', 0];
  return most > (n.en || 0) ? best : 'en';
}
/** Written without spaces between words (or with endings glued on): a cue is found anywhere in the text. */
export const NO_SPACES = new Set(['ja', 'zh', 'ko']);
