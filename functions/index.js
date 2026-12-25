// Ora no WhatsApp: recebe as mensagens da API oficial do WhatsApp (Meta), entende como o chat do app,
// salva tudo no Firebase e responde. Guia de instalação: docs/whatsapp.md
import crypto from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { defineSecret } from "firebase-functions/params";
import { onRequest } from "firebase-functions/v2/https";
import { gerarComIA, mensagemDeErro, processar, textoWhatsApp } from "./motor.js";

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

process.env.TZ = "America/Sao_Paulo"; // "hoje" e "ontem" no horário de Brasília

initializeApp();
const db = getFirestore();
const WA_TOKEN = defineSecret("WHATSAPP_TOKEN");           // token permanente da API do WhatsApp
const WA_VERIFY = defineSecret("WHATSAPP_VERIFY_TOKEN");   // texto qualquer que você escolhe, usado só ao ligar o webhook
const WA_SECRET = defineSecret("WHATSAPP_APP_SECRET");     // "chave secreta do app" da Meta (confere a assinatura das mensagens)
const GEMINI = defineSecret("GEMINI_API_KEY");             // chave do Google AI Studio

const GRAPH = "https://graph.facebook.com/v22.0";
const AJUDA = "Oi! Eu sou a Ora. Para usar por aqui, abra o app, vá em Perfil > WhatsApp, gere um código e me envie: VINCULAR SEUCODIGO";

async function enviar(phoneId, para, texto) {
  const r = await fetch(`${GRAPH}/${phoneId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${WA_TOKEN.value()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: para, type: "text", text: { body: String(texto).slice(0, 4000), preview_url: false } }),
  });
  if (!r.ok) console.error("[WhatsApp] falha ao enviar:", r.status, await r.text().catch(() => ""));
}

// Baixa o áudio da mensagem e pede ao Gemini para transcrever
async function transcrever(ai, mediaId) {
  const h = { Authorization: `Bearer ${WA_TOKEN.value()}` };
  const meta = await (await fetch(`${GRAPH}/${mediaId}`, { headers: h })).json();
  if (!meta.url) throw new Error("sem url do áudio");
  const bin = await fetch(meta.url, { headers: h });
  if (!bin.ok) throw new Error(`áudio ${bin.status}`);
  const dados = Buffer.from(await bin.arrayBuffer()).toString("base64");
  const mime = String(meta.mime_type || "audio/ogg").split(";")[0];
  const texto = await gerarComIA(ai, [{ role: "user", parts: [
    { inlineData: { mimeType: mime, data: dados } },
    { text: "Transcreva este áudio em português do Brasil. Responda somente com o texto falado, sem comentários. Se não houver fala, responda vazio." },
  ] }], { temperature: 0 });
  return String(texto || "").trim();
}

// Vínculo do número com a conta: o app gera um código (users → whatsappCodigos), a pessoa o envia por aqui
async function vincular(phoneId, de, codigoBruto) {
  const codigo = String(codigoBruto || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  // no máximo 8 tentativas por hora por número (impede adivinhar códigos)
  const refT = db.collection("whatsappTentativas").doc(de);
  const bloqueado = await db.runTransaction(async (tx) => {
    const d = (await tx.get(refT)).data() || {};
    const novo = !d.desde || Date.now() - d.desde > 3600e3 ? { n: 0, desde: Date.now() } : d;
    if (novo.n >= 8) return true;
    tx.set(refT, { n: novo.n + 1, desde: novo.desde });
    return false;
  });
  if (bloqueado) return enviar(phoneId, de, "Muitas tentativas. Espere 1 hora e gere um código novo no app.");
  const refC = db.collection("whatsappCodigos").doc(codigo || "-");
  const c = codigo ? (await refC.get()).data() : null;
  if (!c || !c.uid || Date.now() > Number(c.expira)) return enviar(phoneId, de, "Código inválido ou vencido. Gere um novo em Perfil > WhatsApp no app (vale por 10 minutos).");
  await db.collection("whatsappLinks").doc(de).set({ uid: c.uid, criadoEm: Date.now() });
  await db.collection("users").doc(c.uid).collection("config").doc("whatsapp").set({ telefone: de, vinculadoEm: Date.now() });
  await Promise.all([refC.delete(), refT.delete()]);
  return enviar(phoneId, de, "Pronto, número vinculado! 🎉 Agora é só falar comigo como no chat do app. Exemplo: gastei 55 no mercado no pix, ou recebi 200 da minha mãe. Tudo fica salvo na sua Ora Finance.");
}

async function tratar(m, phoneId, ai) {
  const de = m.from;
  // o WhatsApp repete o aviso se a resposta demora: cada mensagem só é processada uma vez
  try { await db.collection("whatsappMsgs").doc(m.id).create({ ts: Date.now() }); } catch { return; }

  const link = (await db.collection("whatsappLinks").doc(de).get()).data();
  let uid = null;
  if (link?.uid) {
    const cfg = (await db.collection("users").doc(link.uid).collection("config").doc("whatsapp").get()).data();
    if (cfg?.telefone === de) uid = link.uid; // desvinculado no app = apagou esse documento
  }

  let texto = "";
  if (m.type === "text") texto = String(m.text?.body || "").trim();
  else if (m.type === "audio" && uid) {
    try { texto = await transcrever(ai, m.audio.id); } catch (e) { console.error("[WhatsApp] áudio:", e); }
    if (!texto) return enviar(phoneId, de, "Não consegui ouvir esse áudio. Pode mandar por texto?");
  } else if (uid) return enviar(phoneId, de, "Por enquanto eu entendo texto e áudio. Me conte o que entrou, saiu ou foi investido.");
  if (!texto) return enviar(phoneId, de, AJUDA);

  const v = /^\s*vincular\s+(\S+)/i.exec(texto);
  if (v) return vincular(phoneId, de, v[1]);
  if (!uid) return enviar(phoneId, de, AJUDA);

  if (/^\s*desvincular\s*$/i.test(texto)) {
    await db.collection("users").doc(uid).collection("config").doc("whatsapp").delete();
    return enviar(phoneId, de, "Número desvinculado. Para voltar, gere um código novo em Perfil > WhatsApp no app.");
  }
  try {
    const resposta = await processar(db, uid, texto, ai);
    await enviar(phoneId, de, (m.type === "audio" ? `🎤 "${texto}"\n\n` : "") + textoWhatsApp(resposta));
  } catch (e) {
    console.error("[WhatsApp] erro:", e);
    await enviar(phoneId, de, mensagemDeErro(e));
  }
}

export const whatsapp = onRequest(
  { region: "southamerica-east1", secrets: [WA_TOKEN, WA_VERIFY, WA_SECRET, GEMINI], timeoutSeconds: 120, maxInstances: 5, memory: "512MiB" },
  async (req, res) => {
    // 1) a Meta confere o endereço uma vez, ao ligar o webhook
    if (req.method === "GET") {
      if (req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === WA_VERIFY.value()) return res.status(200).send(String(req.query["hub.challenge"] || ""));
      return res.sendStatus(403);
    }
    if (req.method !== "POST") return res.sendStatus(405);

    // 2) só aceita avisos assinados pela Meta
    const sig = Buffer.from(req.get("x-hub-signature-256") || "");
    const esperado = Buffer.from(`sha256=${crypto.createHmac("sha256", WA_SECRET.value()).update(req.rawBody).digest("hex")}`);
    if (sig.length !== esperado.length || !crypto.timingSafeEqual(sig, esperado)) return res.sendStatus(401);

    const ai = new GoogleGenAI({ apiKey: GEMINI.value() });
    try {
      for (const entrada of req.body?.entry || []) for (const mudanca of entrada.changes || []) {
        const phoneId = mudanca.value?.metadata?.phone_number_id;
        for (const m of mudanca.value?.messages || []) if (phoneId) await tratar(m, phoneId, ai);
      }
    } catch (e) { console.error("[WhatsApp] falha geral:", e); }
    return res.sendStatus(200); // sempre 200: erros já foram respondidos à pessoa, e a Meta não precisa repetir
  },
);

// API pessoal para outros assistentes (ex.: Muse, da Meta): recebe uma frase, registra como o chat do app e devolve JSON.
//   POST  Authorization: Bearer ora_...   corpo: {"texto": "gastei 55 no mercado no pix"}
// A chave é criada em Perfil > Assistentes. Só o hash dela fica no banco (chavesApi); ela vale só para a sua conta.
export const registrar = onRequest(
  { region: "southamerica-east1", secrets: [GEMINI], timeoutSeconds: 90, maxInstances: 5, memory: "512MiB" },
  async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (req.method !== "POST") return res.status(405).json({ ok: false, erro: "Use POST com o corpo {\"texto\": \"...\"}." });
    const chave = (/^Bearer\s+(\S+)$/i.exec(req.get("authorization") || "") || [])[1];
    if (!chave || chave.length < 20 || chave.length > 200) return res.status(401).json({ ok: false, erro: "Chave ausente ou inválida. Envie o cabeçalho Authorization: Bearer SUA_CHAVE." });
    const dono = (await db.collection("chavesApi").doc(sha256(chave)).get()).data();
    if (!dono?.uid) return res.status(401).json({ ok: false, erro: "Chave inválida ou revogada. Gere outra em Perfil > Assistentes no app." });
    const texto = String(req.body?.texto ?? req.body?.text ?? req.body?.mensagem ?? "").trim();
    if (!texto) return res.status(400).json({ ok: false, erro: "Envie o texto no campo \"texto\". Exemplo: {\"texto\": \"gastei 55 no mercado no pix\"}." });
    if (texto.length > 1500) return res.status(400).json({ ok: false, erro: "Texto grande demais (máximo 1500 caracteres)." });
    try {
      const r = await processar(db, dono.uid, texto, new GoogleGenAI({ apiKey: GEMINI.value() }), "muse");
      return res.status(200).json({ ok: true, resposta: textoWhatsApp(r), lancamentos: r.itens, categoriasCriadas: r.criadas });
    } catch (e) {
      console.error("[API] erro:", e);
      return res.status(500).json({ ok: false, erro: mensagemDeErro(e) });
    }
  },
);
