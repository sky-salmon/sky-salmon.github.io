/* sky-salmon — the heavy part of 轉譜 for a song with singing, off the page's own thread: voice and band apart, what is sung, the beat.
 * in: { left, right } (44100 Hz); out: { stage, p } while it works, then { rest, sung, share, beat } or { error }. One song per worker: ending it
 * gives the memory back. The voice network is Spleeter's (Deezer, MIT; assets/models/spleeter), run by ONNX Runtime Web (Microsoft, MIT). */
import * as ort from './vendor/ort/ort.wasm.min.mjs';
import { separate, sungNotes, findBeat } from './transcribe-voice.js';

const say = (stage, p) => postMessage({ stage, p });
async function load(url) {
  const r = await fetch(url); if (!r.ok) throw new Error('model ' + r.status);
  const all = +r.headers.get('content-length') || 19656613, parts = []; let got = 0; const from = r.body.getReader();
  for (;;) { const { done, value } = await from.read(); if (done) break; parts.push(value); got += value.length; say('model', Math.min(1, got / all)); }
  const out = new Uint8Array(got); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out;
}
onmessage = async ({ data }) => {
  try {
    ort.env.wasm.wasmPaths = new URL('./vendor/ort/', import.meta.url).href; ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    const net = await ort.InferenceSession.create(await load(new URL('../models/spleeter/voice.onnx', import.meta.url)), { executionProviders: ['wasm'] });
    const { voice, rest } = await separate(data.left, data.right, async x => (await net.run({ x: new ort.Tensor('float32', x, [1, 2, 512, 1024]) })).y.data, p => say('split', p));
    await net.release();
    const { notes, share } = await sungNotes(voice, p => say('voice', p)), beat = await findBeat(rest);
    let v = 0, a = 0; for (let i = 0; i < voice.length; i++) { v += voice[i] ** 2; a += (voice[i] + rest[i]) ** 2; }
    postMessage({ rest, sung: notes, share, level: 10 * Math.log10((v + 1e-9) / (a + 1e-9)), beat }, [rest.buffer]);
  } catch (e) { postMessage({ error: String((e && e.message) || e) }); }
};
