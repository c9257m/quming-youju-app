/* 语音朗读封装：只用浏览器内置 Web Speech API，不加载任何音频资源。
   设计前提（必须在界面侧交代清楚）：
   SpeechSynthesis 只接受汉字文本，不接受拼音，因此多音字的实际读音由系统语音引擎
   自行判断，可能与本项目字库标注的读音不同（例如字库标注 yuè 的「乐」常被读成 lè）。
   所以朗读只作为「连读听感」的辅助证据，不能替代界面上的带声调标注。 */

/* 语速：中文单字默认语速偏快，单字放得更慢才听得清声调，名字连读略带节奏即可 */
const SPEAK_RATE = { char: 0.7, name: 0.82 };

/* 语音列表缓存：部分浏览器首次取到的是空数组，必须等 voiceschanged 事件 */
let voicePromise = null;

/* 判断当前环境是否具备语音合成能力，服务端渲染时返回 false */
export function speechSupported() {
  return (
    typeof window !== "undefined" &&
    !!window.speechSynthesis &&
    typeof window.SpeechSynthesisUtterance === "function"
  );
}

/* 从语音列表里挑一个中文语音：优先本地语音（断网可用），其次任意 zh 语音 */
function pickChineseVoice(voices) {
  if (!voices || !voices.length) return null;
  const chinese = voices.filter(function (v) {
    return /^zh([-_]|$)/i.test(v.lang || "");
  });
  if (!chinese.length) return null;
  const local = chinese.find(function (v) { return v.localService; });
  return local || chinese[0];
}

/* 确认可用中文语音，返回 voice 或 null。
   结果（含 null）会被缓存，避免每次点击都重新等一轮探测。 */
export function ensureChineseVoice() {
  if (!speechSupported()) return Promise.resolve(null);
  if (voicePromise) return voicePromise;

  voicePromise = new Promise(function (resolve) {
    const synth = window.speechSynthesis;
    const immediate = pickChineseVoice(synth.getVoices() || []);
    if (immediate) {
      resolve(immediate);
      return;
    }
    let settled = false;
    /* 只结算一次：先派发 voiceschanged 就用新列表，超时就按「无中文语音」处理 */
    const finish = function () {
      if (settled) return;
      settled = true;
      synth.removeEventListener("voiceschanged", finish);
      resolve(pickChineseVoice(synth.getVoices() || []));
    };
    synth.addEventListener("voiceschanged", finish);
    /* 精简版 Linux、部分内嵌浏览器永远不派发 voiceschanged，4 秒后放弃 */
    setTimeout(finish, 4000);
  });

  return voicePromise;
}

/* 朗读一段中文文本。slow 为 true 时按单字语速读。
   返回 Promise<boolean>：false 表示当前环境没有可用的中文语音。 */
export function speakChinese(text, options) {
  const opts = options || {};
  if (!speechSupported() || !text) return Promise.resolve(false);

  return ensureChineseVoice().then(function (voice) {
    if (!voice) return false;
    const synth = window.speechSynthesis;
    /* 打断上一段，避免连点后多个语音排队叠在一起 */
    synth.cancel();
    const utterance = new window.SpeechSynthesisUtterance(String(text));
    utterance.voice = voice;
    utterance.lang = voice.lang || "zh-CN";
    utterance.rate = opts.slow ? SPEAK_RATE.char : SPEAK_RATE.name;
    utterance.pitch = 1;
    utterance.volume = 1;
    synth.speak(utterance);
    return true;
  });
}

/* 立即停止朗读，切换视图或关闭抽屉时调用 */
export function stopSpeaking() {
  if (!speechSupported()) return;
  window.speechSynthesis.cancel();
}
