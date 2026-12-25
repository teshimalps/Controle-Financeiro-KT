// Motor do chat da Ora no servidor (WhatsApp). É o mesmo raciocínio do Chat.jsx do app, escrito com o Firebase Admin.
// Se mudar uma regra lá (src/Chat.jsx), mude aqui também. Prompt, leitor local e regras de texto vêm de src/ (copiar.js).
import { FieldValue } from "firebase-admin/firestore";
import { lerLocal } from "./lerLocal.js";
import { RE_INV, RE_REND, RE_RESG, acharCat, montar, norm, proximoMes } from "./oraBase.js";
import { brlReal, hoje, nomeTipo, paleta, saldoItem, slug } from "./util.js";

const novoId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const clonar = (grupos) => (grupos || []).map((g) => ({ ...g, itens: (g.itens || []).map((i) => ({ ...i })) }));
const ARCA = [
  { id: "acoes", letra: "A", nome: "Ações e Negócios", cor: "#00C2FF" },
  { id: "real-estate", letra: "R", nome: "Real Estate (FII)", cor: "#FBBF24" },
  { id: "caixa", letra: "C", nome: "Caixa (Renda Fixa)", cor: "#34D399" },
  { id: "internacional", letra: "A", nome: "Ativos Internacionais", cor: "#8B5CF6" },
];
const destinoAntigo = (nome) => {
  const n = norm(nome);
  if (/acoes|negocio|bolsa|dividendo/.test(n)) return "acoes";
  if (/fii|fundo|imobili|real estate|tijolo/.test(n)) return "real-estate";
  if (/exterior|internacional|global|dolar|stock|reit/.test(n)) return "internacional";
  return "caixa";
};
// mesma regra de src/carteira.js (arcaGrupos)
function arcaGrupos(grupos) {
  const saida = ARCA.map((a) => ({ ...a, meta: 0, itens: [] }));
  const por = Object.fromEntries(saida.map((g) => [g.id, g]));
  clonar(grupos).forEach((g) => {
    const alvo = por[g.id] || por[destinoAntigo(g.nome)];
    alvo.itens.push(...g.itens);
    if (!alvo.meta && Number(g.meta)) alvo.meta = Number(g.meta);
  });
  return saida;
}
const mesAtual = () => hoje().slice(0, 7);
const diaDoMes = (mes, dia) => {
  const ultimo = new Date(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0).getDate();
  return String(Math.min(Math.max(Math.floor(Number(dia)) || 1, 1), ultimo)).padStart(2, "0");
};
const padrao = (f) => (f.tipo === "entrada" ? "Entradas Fixas" : "Gastos Fixos");

// Tenta os modelos na ordem; cada um tem 25 s
export async function gerarComIA(ai, prompt, config = { responseMimeType: "application/json", temperature: 0 }) {
  let ultimo;
  for (const model of ["gemini-3.6-flash", "gemini-3.5-flash-lite"]) {
    try {
      const r = await Promise.race([
        ai.models.generateContent({ model, contents: prompt, config }),
        new Promise((_, no) => setTimeout(() => no(new Error("tempo esgotado")), 25000)),
      ]);
      return r.text;
    } catch (e) { ultimo = e; console.warn(`[Ora] modelo ${model} falhou:`, e.message); }
  }
  throw ultimo;
}

export const mensagemDeErro = (err) =>
  err.message === "nada" ? "Não entendi nenhum lançamento. Exemplo: -55 mercado pix, ou recebi 12 da minha mãe."
  : /tempo esgotado/.test(err.message) ? "A IA demorou demais para responder. Tente de novo. Lançamentos simples, como -55 mercado pix, são registrados sem depender dela."
  : /429|quota|RESOURCE_EXHAUSTED/i.test(err.message) ? "Muitas mensagens em pouco tempo (limite da IA). Espere cerca de 1 minuto e tente de novo."
  : "A IA está instável agora. Tente de novo em instantes. Lançamentos simples, como -55 mercado pix, funcionam sem ela.";

// Entende a mensagem, grava lançamentos, categorias, fixos e carteira, e guarda a conversa no histórico do app.
// Devolve { texto, itens, criadas } com a resposta da Ora.
export async function processar(db, uid, t, ai, via = "whatsapp") {
  const u = db.collection("users").doc(uid);
  const [catsS, cartS, fixosS, metasS, invS, histS] = await Promise.all([
    u.collection("categorias").get(),
    u.collection("config").doc("carteira").get(),
    u.collection("config").doc("fixos").get(),
    u.collection("config").doc("metasValor").get(),
    u.collection("lancamentos").where("tipo", "==", "investimento").get(),
    u.collection("mensagens").orderBy("ts", "desc").limit(4).get(),
  ]);
  const cats = catsS.docs.map((d) => d.data());
  const cartRaw = cartS.data()?.grupos || [];
  const metas = metasS.data()?.lista || [];
  const fixosAtuais = fixosS.data()?.lista || [];
  const inv = invS.docs.map((d) => d.data());
  const hist = histS.docs.map((d) => d.data()).reverse().map((m) => `${m.de === "eu" ? "Pessoa" : "Ora"}: ${m.texto}`).join("\n");
  const salvar = (m) => u.collection("mensagens").add({ itens: [], criadas: [], via, ...m, ts: Date.now() });
  await salvar({ de: "eu", texto: t });

  try {
    const grupos = arcaGrupos(cartRaw);
    const carteiraItens = grupos.flatMap((g) => g.itens);
    let carteiraMudou = false;
    const acharItem = (txt) => { const n = norm(txt); return n ? carteiraItens.find((i) => norm(i.nome) === n) || carteiraItens.find((i) => norm(i.nome).includes(n) || n.includes(norm(i.nome))) || null : null; };
    const catsLocal = [...cats, ...carteiraItens.filter((i) => !cats.some((c) => norm(c.nome) === norm(i.nome))).map((i) => ({ nome: i.nome, grupo: "investimento", pai: "" }))];
    const local = lerLocal(t, catsLocal, metas, hoje());
    let lista = local ? [local] : null;
    if (!lista) {
      const itensCarteira = cartRaw.flatMap((g) => (g.itens || []).map((i) => `${i.nome} (tipo ${g.nome})`));
      const bruto = (await gerarComIA(ai, montar(t, cats, hist, metas, fixosAtuais, itensCarteira))).replace(/```json|```/g, "").trim();
      lista = /^[[{]/.test(bruto) ? JSON.parse(bruto) : [{ acao: "responder", texto: bruto }];
      if (!Array.isArray(lista)) lista = [lista];
    }
    const itens = [], criadas = [], respostas = [], gravar = [];
    const cadastrar = (nome) => {
      const g = grupos.find((x) => x.id === "caixa");
      const novo = { id: novoId(), nome, inicial: 0 };
      g.itens.push(novo);
      carteiraItens.push(novo);
      carteiraMudou = true;
      respostas.push(`Cadastrei "${nome}" na sua Wallet (Caixa - Renda Fixa). Se for de outro grupo, mude em Wallet.`);
      return novo;
    };
    const novaCat = (nome, grupo, pai = "", aporte = "") => {
      gravar.push(u.collection("categorias").doc(slug(nome)).set({ nome, grupo, pai, cor: paleta[cats.length % paleta.length], ...(aporte ? { aporte } : {}) }));
      cats.push({ nome, grupo, pai, ...(aporte ? { aporte } : {}) });
    };
    const tn = norm(t);
    const fixos = fixosAtuais.map((f) => ({ ...f }));
    const alterados = [];
    let fixosMudou = false;
    const acharFixo = (nome) => { const n = norm(nome); return n ? fixos.find((f) => norm(f.nome) === n) || fixos.find((f) => norm(f.nome).includes(n) || n.includes(norm(f.nome))) || null : null; };
    const unico = lista.filter((a) => a.acao === "lancar").length === 1;
    for (const a of lista) {
      if (a.acao === "responder" && a.texto) {
        respostas.push(String(a.texto));
      } else if (String(a.acao || "").startsWith("fixo_")) {
        const mes = hoje().slice(0, 7);
        const tipoF = a.tipo === "entrada" ? "entrada" : "saida";
        const dia = Math.min(Math.max(Math.floor(Number(a.dia)) || 0, 0), 31);
        const catTxt = String(a.categoria || "").trim();
        const catF = (tp) => {
          const nomeC = acharCat(cats, catTxt, ["gasto", "entrada"], true)?.nome || catTxt || (tp === "entrada" ? "Entradas Fixas" : "Gastos Fixos");
          if (!acharCat(cats, nomeC, ["gasto", "entrada"], true)) novaCat(nomeC, tp === "entrada" ? "entrada" : "gasto");
          return nomeC;
        };
        const pagF = () => acharCat(cats, a.pagamento, ["pagamento"])?.nome || String(a.pagamento || "").trim();
        if (a.acao === "fixo_criar") {
          const valor = Number(a.valor), nome = String(a.nome || "").trim();
          if (!nome || !(valor > 0)) { respostas.push("Para criar um fixo preciso do nome e do valor. Exemplo: meu salário de 2000 é uma entrada fixa."); continue; }
          let f = fixos.find((x) => (x.tipo || "saida") === tipoF && norm(x.nome) === norm(nome));
          const novoF = !f;
          if (!f) { f = { id: novoId(), tipo: tipoF, nome, inicio: mes }; fixos.push(f); }
          Object.assign(f, { valor, categoria: catF(tipoF), pagamento: tipoF === "saida" ? pagF() : "", dia: dia || f.dia || 1, ativo: true });
          if (!novoF) alterados.push(f);
          fixosMudou = true;
          respostas.push(`${tipoF === "entrada" ? "Entrada fixa" : "Gasto fixo"} "${f.nome}" de ${brlReal(valor)} ${novoF ? "criado" : "atualizado"}: entra todo mês, no dia ${f.dia}. Veja e edite na aba Fixos.`);
        } else {
          const f = acharFixo(a.nome);
          if (!f) { respostas.push(`Não achei nenhum fixo chamado "${a.nome}". Veja a lista na aba Fixos.`); continue; }
          if (a.acao === "fixo_desativar") {
            Object.assign(f, { ativo: false, fim: mes });
            respostas.push(`"${f.nome}" desativado: não será mais lançado nos próximos meses. Para voltar, diga "ativa o fixo ${f.nome}".`);
          } else if (a.acao === "fixo_ativar") {
            Object.assign(f, { ativo: true, inicio: mes, fim: "" });
            respostas.push(`"${f.nome}" ativado de novo.`);
          } else if (a.acao === "fixo_alterar") {
            const feitos = [];
            if (String(a.novoNome || "").trim()) { f.nome = String(a.novoNome).trim(); feitos.push("nome"); }
            if (Number(a.valor) > 0) { f.valor = Number(a.valor); feitos.push(`valor ${brlReal(f.valor)}`); }
            if (catTxt) { f.categoria = catF(f.tipo === "entrada" ? "entrada" : "saida"); feitos.push(`categoria ${f.categoria}`); }
            if (a.pagamento && f.tipo !== "entrada") { f.pagamento = pagF(); feitos.push(`pagamento ${f.pagamento}`); }
            if (dia) { f.dia = dia; feitos.push(`dia ${dia}`); }
            if (!feitos.length) { respostas.push(`O que você quer mudar em "${f.nome}"? Por exemplo: o valor, o dia ou a forma de pagamento.`); continue; }
            alterados.push(f);
            respostas.push(`"${f.nome}" atualizado: ${feitos.join(", ")}. Vale a partir deste mês.`);
          } else continue;
          fixosMudou = true;
        }
      } else if (a.acao === "criar_categoria" && a.nome && ["gasto", "entrada", "investimento", "pagamento"].includes(a.grupo)) {
        novaCat(a.nome, a.grupo, a.pai || "");
        criadas.push(a.nome);
        if (a.grupo === "investimento" && a.pai !== "Rendimentos" && !acharItem(a.nome)) cadastrar(String(a.nome).trim());
      } else if ((nomeTipo[a.tipo] || a.tipo === "rendimento") && Number(a.valor) !== 0 && /^\d{4}-\d{2}-\d{2}$/.test(a.data)) {
        let tipo = a.tipo, valor = Number(a.valor);
        const temInv = !!acharCat(cats, a.categoria, ["investimento"]) || /cofrinho|investiment/.test(tn);
        if (unico) {
          if (RE_REND.test(tn)) tipo = "rendimento";
          else if (RE_RESG.test(tn) && temInv) { tipo = "investimento"; valor = -Math.abs(valor); }
          else if (RE_INV.test(tn)) tipo = "investimento";
        }
        if (valor < 0 && tipo !== "investimento" && tipo !== "rendimento") valor = Math.abs(valor);
        let nomeCat, rend = false, investId;
        if (tipo === "rendimento" || tipo === "investimento") {
          rend = tipo === "rendimento";
          let it = acharItem(a.categoria);
          if (!it) {
            const dono = rend ? cats.find((x) => x.pai === "Rendimentos" && norm(x.nome) === norm(a.categoria))?.aporte : "";
            const base = dono || (rend ? String(a.categoria || "").replace(/^Rendimentos?\s*/i, "") : a.categoria);
            const nomeNovo = String(base || "").trim() || "Outros";
            it = acharItem(nomeNovo) || cadastrar(nomeNovo);
          }
          nomeCat = it.nome;
          investId = it.id;
          if (!rend && valor < 0) {
            const donoRendC = Object.fromEntries(cats.filter((x) => x.pai === "Rendimentos").map((x) => [x.nome, x.aporte]));
            const saldoAtual = saldoItem(it, [...inv, ...itens.filter((i) => i.tipo === "investimento")], donoRendC);
            if (-valor > saldoAtual + 0.005) { respostas.push(`Não registrei o resgate: ${it.nome} tem ${brlReal(Math.max(saldoAtual, 0))} e você pediu para tirar ${brlReal(-valor)}.`); continue; }
          }
        } else {
          nomeCat = acharCat(cats, a.categoria, ["gasto", "entrada"], true)?.nome;
          if (!nomeCat) {
            if (tipo === "saida") { nomeCat = "Despesa Eventual"; if (!acharCat(cats, nomeCat, ["gasto"], true)) novaCat(nomeCat, "gasto"); }
            else nomeCat = "Outros";
          }
        }
        const pagto = acharCat(cats, a.pagamento, ["pagamento"]);
        const credito = tipo === "saida" && (pagto ? pagto.pai === "Crédito" : /credito|cartao/.test(norm(a.pagamento)) && !/debito/.test(norm(a.pagamento)));
        const fatura = credito && !a.mesCitado;
        const nm = norm(a.meta);
        const meta = nm && tipo === "investimento" ? metas.find((m) => norm(m.nome) === nm) || metas.find((m) => norm(m.nome).includes(nm) || nm.includes(norm(m.nome))) : null;
        const l = { tipo: tipo === "rendimento" ? "investimento" : tipo, valor, data: fatura ? proximoMes(a.data) : a.data, categoria: nomeCat, descricao: a.descricao || "", pagamento: pagto?.nome || a.pagamento || "", ...(fatura ? { dataCompra: a.data } : {}), ...(rend ? { rendimento: true } : {}), ...(meta ? { metaId: meta.id } : {}), ...(investId ? { investId } : {}) };
        gravar.push(u.collection("lancamentos").add({ ...l, criadoEm: FieldValue.serverTimestamp() }));
        itens.push(l);
      }
    }
    const donoRend = Object.fromEntries(cats.filter((x) => x.pai === "Rendimentos").map((x) => [x.nome, x.aporte]));
    const novosInv = itens.filter((i) => i.tipo === "investimento");
    carteiraItens.filter((it) => novosInv.some((i) => i.investId === it.id)).forEach((it) => respostas.push(`Saldo do ${it.nome}: ${brlReal(saldoItem(it, [...inv, ...novosInv], donoRend))}`));
    if (fixosMudou) {
      gravar.push(u.collection("config").doc("fixos").set({ lista: fixos }, { merge: true }));
      for (const f of alterados) {
        if (f.ativo === false) continue;
        const mes = mesAtual();
        gravar.push(u.collection("lancamentos").doc(`fixo_${f.id}_${mes}`).update({
          valor: Number(f.valor) || 0, descricao: f.nome, categoria: String(f.categoria || "").trim() || padrao(f),
          pagamento: f.tipo === "entrada" ? "" : f.pagamento || "", data: `${mes}-${diaDoMes(mes, f.dia)}`,
        }).catch(() => {})); // ainda não existe neste mês: tudo bem
      }
    }
    if (carteiraMudou) gravar.push(u.collection("config").doc("carteira").set({ grupos }, { merge: true }));
    if (!itens.length && !criadas.length && !respostas.length) throw new Error("nada");
    const resposta = { texto: respostas.join("\n\n") || "Feito:", itens, criadas };
    gravar.push(salvar({ de: "ia", ...resposta }));
    await Promise.all(gravar);
    return resposta;
  } catch (err) {
    console.error(err);
    const resposta = { texto: mensagemDeErro(err), itens: [], criadas: [] };
    await salvar({ de: "ia", ...resposta }).catch(console.error);
    return resposta;
  }
}

// Texto da resposta para o WhatsApp: a fala da Ora + uma linha para cada lançamento
export function textoWhatsApp({ texto, itens, criadas }) {
  const linhas = [texto];
  for (const c of criadas || []) linhas.push(`Criada: ${c}`);
  for (const i of itens || []) {
    const rotulo = i.rendimento ? "Rendimento" : i.tipo === "investimento" && i.valor < 0 ? "Resgate" : nomeTipo[i.tipo];
    const data = i.data.split("-").reverse().join("/");
    linhas.push(`✅ ${rotulo} ${brlReal(i.valor)} em ${data}${i.dataCompra ? ` (compra em ${i.dataCompra.split("-").reverse().slice(0, 2).join("/")}, fatura do mês seguinte)` : ""} · ${i.categoria}${i.descricao ? ` · ${i.descricao}` : ""}${i.pagamento ? ` · ${i.pagamento}` : ""}`);
  }
  return linhas.join("\n\n");
}
