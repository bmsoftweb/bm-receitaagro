import crypto from 'crypto';
import { Router } from 'express';
import forge from 'node-forge';
import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib';
import { P12Signer } from '@signpdf/signer-p12';
import { SignPdf } from '@signpdf/signpdf';
import { config, contextoServidor } from './config.js';
import { pool } from './compendioBulas.js';
import { BmapiError, agoraISO } from './bmapi.js';
import { rota, idParam } from './util.js';

/**
 * Assinatura digital da receita com o certificado A1 (.pfx) do profissional.
 * O .pfx fica no MySQL central (receitaagro.profissionais_certificados, por servidor e profissional):
 * a bmAPI só aceita imagem no upload de blob. A senha vai criptografada (AES-256-GCM).
 */

// shortcut: chave derivada do SESSION_SECRET; se ele mudar, as senhas guardadas precisam ser informadas de novo
const chave = () => {
  if (!config.sessionSecret) throw new BmapiError('SESSION_SECRET não configurado no .env do ReceitaAgro.', 500);
  return crypto.scryptSync(config.sessionSecret, 'receitaagro:certificado', 32);
};

export function cifrar(texto: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chave(), iv);
  const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), dados].map((b) => b.toString('base64')).join('.');
}

export function decifrar(guardado: string): string {
  const [iv, tag, dados] = guardado.split('.').map((x) => Buffer.from(x, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', chave(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(dados), d.final()]).toString('utf8');
}

interface InfoCertificado { titular: string; documento: string; validade: string }

/** Abre o .pfx: senha errada, sem chave privada ou vencido dá erro claro */
export function lerPfx(pfx: Buffer, senha: string): InfoCertificado {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString('binary')), senha);
  } catch (e: any) {
    throw new BmapiError(/password|MAC/i.test(e?.message) ? 'Senha do certificado incorreta.' : 'Arquivo não é um certificado .pfx válido.');
  }
  const temChave = (p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag]?.length
    || p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag]?.length);
  if (!temChave) throw new BmapiError('O .pfx não tem a chave privada (exporte o certificado com a chave).');
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || []).map((b) => b.cert!).filter(Boolean);
  // O do titular é o que não é de autoridade certificadora
  const cert = certs.find((c) => !(c.getExtension('basicConstraints') as any)?.cA) || certs[0];
  if (!cert) throw new BmapiError('O .pfx não tem certificado.');
  // ICP-Brasil: CN "NOME:CPF"
  const cn = String(cert.subject.getField('CN')?.value || '');
  const [titular, documento = ''] = cn.split(':');
  const fim = cert.validity.notAfter;
  if (fim.getTime() < Date.now()) throw new BmapiError(`Certificado vencido em ${fim.toLocaleDateString('pt-BR')}.`);
  return { titular: titular.trim(), documento: documento.replace(/\D/g, ''), validade: fim.toISOString().slice(0, 10) };
}

const numeroServidor = () => {
  const n = contextoServidor.getStore()?.numero;
  if (!n) throw new BmapiError('Sem servidor na sessão.', 500);
  return n;
};

async function certificadoDo(idProf: number) {
  const [[c]] = await pool.query<any[]>(
    'SELECT arquivo, senha, titular, documento, validade FROM profissionais_certificados WHERE servidor_id = ? AND profissional_id = ?',
    [numeroServidor(), idProf],
  );
  return c || null;
}

/** Certificados dos profissionais do servidor da sessão (para a lista de profissionais) */
export async function certificadosDoServidor(): Promise<Map<number, { titular: string; validade: string }>> {
  const [linhas] = await pool.query<any[]>('SELECT profissional_id id, titular, validade FROM profissionais_certificados WHERE servidor_id = ?', [numeroServidor()]);
  return new Map(linhas.map((l) => [Number(l.id), { titular: String(l.titular || ''), validade: String(l.validade || '').slice(0, 10) }]));
}

export function createAssinaturaRouter() {
  const r = Router();

  r.get('/profissionais/:id/certificado', rota(async (req, res) => {
    const c = await certificadoDo(idParam(req));
    res.json(c ? { titular: c.titular, documento: c.documento, validade: String(c.validade).slice(0, 10) } : null);
  }));

  /** Corpo: { arquivo: base64 do .pfx, senha } */
  r.put('/profissionais/:id/certificado', rota(async (req, res) => {
    const id = idParam(req);
    const arquivo = Buffer.from(String(req.body?.arquivo || ''), 'base64');
    const senha = String(req.body?.senha ?? '');
    if (!arquivo.length) throw new BmapiError('Escolha o arquivo .pfx do certificado.');
    const info = lerPfx(arquivo, senha);
    const agora = agoraISO().slice(0, 19).replace('T', ' ');
    await pool.query(
      `INSERT INTO profissionais_certificados (servidor_id, profissional_id, arquivo, senha, titular, documento, validade, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE arquivo = VALUES(arquivo), senha = VALUES(senha), titular = VALUES(titular),
         documento = VALUES(documento), validade = VALUES(validade), atualizado_em = VALUES(atualizado_em)`,
      [numeroServidor(), id, arquivo, cifrar(senha), info.titular, info.documento, info.validade, agora, agora],
    );
    res.json(info);
  }));

  r.delete('/profissionais/:id/certificado', rota(async (req, res) => {
    await pool.query('DELETE FROM profissionais_certificados WHERE servidor_id = ? AND profissional_id = ?', [numeroServidor(), idParam(req)]);
    res.json({ ok: true });
  }));

  return r;
}

// ======================= PDF da receita =======================

const MARGEM = 36;
const A4: [number, number] = [595.28, 841.89];

/** Helvetica padrão só tem WinAnsi: troca o que não cabe */
const winAnsi = (t: unknown) => String(t ?? '')
  .replace(/\r/g, '').replace(/\t/g, ' ')
  .replace(/[^\n\x20-\x7e\xa0-\xff–—•“”‘’…€]/g, '?');

const dataBR = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : iso);
const decimal = (v: unknown, casas: number) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const doc = (d: string) => {
  const x = String(d || '').replace(/\D/g, '');
  if (x.length === 11) return x.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (x.length === 14) return x.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return d || '';
};

/** Escreve de cima para baixo, quebrando linha e página */
class Escritor {
  page!: PDFPage;
  y = 0;
  constructor(private pdf: PDFDocument, private f: PDFFont, private fb: PDFFont) { this.novaPagina(); }
  novaPagina() {
    this.page = this.pdf.addPage(A4);
    this.y = A4[1] - MARGEM;
  }
  espaco(alt: number) { if (this.y - alt < MARGEM + 20) this.novaPagina(); }
  linhas(texto: string, largura: number, tam: number, negrito = false): string[] {
    const font = negrito ? this.fb : this.f;
    const saida: string[] = [];
    for (const par of winAnsi(texto).split('\n')) {
      let atual = '';
      for (const palavra of par.split(' ')) {
        const tenta = atual ? `${atual} ${palavra}` : palavra;
        if (font.widthOfTextAtSize(tenta, tam) <= largura || !atual) atual = tenta;
        else { saida.push(atual); atual = palavra; }
      }
      saida.push(atual);
    }
    return saida;
  }
  texto(texto: string, o: { x?: number; largura?: number; tam?: number; negrito?: boolean; cor?: number } = {}) {
    const { x = MARGEM, largura = A4[0] - 2 * MARGEM - (x - MARGEM), tam = 9, negrito = false, cor = 0 } = o;
    for (const l of this.linhas(texto, largura, tam, negrito)) {
      this.espaco(tam + 2);
      this.page.drawText(l, { x, y: this.y - tam, size: tam, font: negrito ? this.fb : this.f, color: rgb(cor, cor, cor) });
      this.y -= tam + 2.5;
    }
  }
  rotulo(t: string, x = MARGEM) { this.texto(t.toUpperCase(), { x, tam: 6.5, cor: 0.45 }); }
  linha(grossura = 0.6) {
    this.espaco(6);
    this.page.drawLine({ start: { x: MARGEM, y: this.y - 2 }, end: { x: A4[0] - MARGEM, y: this.y - 2 }, thickness: grossura });
    this.y -= 7;
  }
  /** Colunas lado a lado: cada uma escreve a partir do mesmo y; segue do mais baixo */
  colunas(blocos: ((x: number, largura: number) => void)[], gap = 14) {
    const largura = (A4[0] - 2 * MARGEM - gap * (blocos.length - 1)) / blocos.length;
    const topo = this.y;
    const pagina = this.page;
    let menor = topo;
    blocos.forEach((b, i) => {
      this.page = pagina;
      this.y = topo;
      b(MARGEM + i * (largura + gap), largura);
      menor = Math.min(menor, this.y);
    });
    this.y = menor;
  }
}

/** Selo "Documento assinado digitalmente" acima da linha de assinatura do profissional */
function carimbo(e: Escritor, f: PDFFont, fb: PDFFont, x: number, largura: number, titular: string, quando: string) {
  const alt = 50;
  const verde = rgb(0.09, 0.42, 0.27);
  const topo = e.y;
  e.page.drawRectangle({ x, y: topo - alt, width: largura, height: alt, color: rgb(0.94, 0.98, 0.95), borderColor: verde, borderWidth: 0.8 });
  // Escudo com visto
  const cx = x + 8;
  const cy = topo - 10;
  e.page.drawSvgPath('M 14 0 L 28 5 L 28 16 C 28 26 21 32 14 35 C 7 32 0 26 0 16 L 0 5 Z', { x: cx, y: cy, color: verde, scale: 0.85 });
  e.page.drawSvgPath('M 7 17 L 12 22 L 21 11', { x: cx, y: cy, borderColor: rgb(1, 1, 1), borderWidth: 2.4, scale: 0.85 });
  const tx = x + 40;
  const max = largura - 46;
  const escreve = (t: string, y: number, tam: number, font: PDFFont, cor = rgb(0.15, 0.15, 0.15)) => {
    let txt = winAnsi(t);
    while (txt.length > 4 && font.widthOfTextAtSize(txt, tam) > max) txt = `${txt.slice(0, -2)}…`;
    e.page.drawText(txt, { x: tx, y, size: tam, font, color: cor });
  };
  escreve('Documento assinado digitalmente', topo - 11, 7.5, fb, verde);
  escreve(titular, topo - 22, 8, fb);
  escreve(`Data: ${quando}`, topo - 32, 7, f);
  escreve('Verifique em https://validar.iti.gov.br', topo - 42, 7, f);
  e.y = topo - alt - 14;
}

/** Mesmo conteúdo da impressão da tela (Impressao em ReceitasView) */
async function montarPdf(d: any, assinante: { titular: string; documento: string }): Promise<PDFDocument> {
  const pdf = await PDFDocument.create();
  const f = await pdf.embedFont(StandardFonts.Helvetica);
  const fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const e = new Escritor(pdf, f, fb);
  const { receita: r, produtos, profissional: p, cliente: c, empresa: emp } = d;
  pdf.setTitle(`Receita agronômica ${r.numeroReceitaFull || r.numeroReceita}`);
  pdf.setAuthor(p.nome);

  e.colunas([
    (x, l) => {
      e.texto('RECEITA AGRONÔMICA', { x, largura: l, tam: 14, negrito: true });
      e.texto(`${emp.fantasia || emp.nome} • CNPJ ${doc(emp.cnpj)} • ${emp.cidade}/${emp.uf}`, { x, largura: l });
    },
    (x, l) => {
      const dir = (t: string, tam = 9, negrito = false) => {
        const w = (negrito ? fb : f).widthOfTextAtSize(winAnsi(t), tam);
        e.texto(t, { x: x + Math.max(0, l - w), largura: l, tam, negrito });
      };
      dir(`Nº ${r.numeroReceitaFull || r.numeroReceita}`, 11, true);
      dir(`ART ${r.numeroArt} • ${dataBR(r.data)}`);
      if (Number(r.numeroReceitaCidasc) > 0) dir(`CIDASC nº ${r.numeroReceitaCidasc}`);
    },
  ]);
  e.linha(1.5);
  e.colunas([
    (x, l) => {
      e.rotulo('Produtor', x);
      e.texto(c.nome, { x, largura: l, negrito: true });
      e.texto(`${doc(c.doc)}${c.iprural ? ` • IPR ${c.iprural}` : ''}`, { x, largura: l });
      e.texto(`${c.endereco} ${c.numero} ${c.bairro} • ${c.cidade}/${c.uf}`, { x, largura: l });
    },
    (x, l) => {
      e.rotulo('Local da aplicação', x);
      e.texto(r.localAplicacao || '', { x, largura: l });
      e.texto(`Lat ${r.latitude} • Lon ${r.longitude} • Alt ${r.altitude} m`, { x, largura: l });
      e.texto(`Cultura: ${r.culturaNome}`, { x, largura: l, negrito: true });
    },
  ]);

  produtos.forEach((x: any, i: number) => {
    e.y -= 4;
    e.espaco(60);
    e.linha();
    e.texto(`${i + 1}. ${x.defensivo}    Classe: ${x.classificacaoToxicologica}`, { negrito: true });
    e.texto(`Ingredientes: ${x.ingredientes}`);
    e.texto(`Praga: ${x.praga} (${x.pragaCientifico})${x.estagioProblema ? ` • ${x.estagioProblema}` : ''}`);
    e.colunas([
      (cx, l) => { e.rotulo('Dose', cx); e.texto(`${decimal(x.dose, 4)} ${x.doseUn}`, { x: cx, largura: l }); },
      (cx, l) => { e.rotulo('Calda', cx); e.texto(`${x.calda} L/ha`, { x: cx, largura: l }); },
      (cx, l) => { e.rotulo('Área / aplicações', cx); e.texto(`${decimal(x.area, 2)} ${x.areaUn} • ${x.nrAplic}x`, { x: cx, largura: l }); },
      (cx, l) => { e.rotulo('Quantidade', cx); e.texto(`${decimal(x.qtdade, 4)} ${x.qtdadeUn}`, { x: cx, largura: l, negrito: true }); },
    ], 8);
    e.texto(`Aplicação: ${x.aplicacao}${x.aplicacaoLiberado ? ` • ${x.aplicacaoLiberado}` : ''} • Carência: ${x.carencia}`);
    if (x.diagnostico) e.texto(`Diagnóstico: ${x.diagnostico}`);
    if (x.modoAplicacao) { e.rotulo('Modo de aplicação'); e.texto(x.modoAplicacao, { tam: 8 }); }
    if (x.precaucoesUso) { e.rotulo('Precauções de uso'); e.texto(x.precaucoesUso, { tam: 8 }); }
  });

  const obs = [r.recomendacoes, ...(r.obs || [])].filter(Boolean);
  if (obs.length) {
    e.y -= 4;
    e.linha();
    e.rotulo('Recomendações e observações');
    for (const o of obs) e.texto(o);
  }

  e.y -= 16;
  e.espaco(110);
  const quando = agoraISO().slice(0, 19).replace('T', ' ');
  carimbo(e, f, fb, MARGEM, (A4[0] - 2 * MARGEM - 40) / 2, assinante.titular, `${dataBR(quando)}${quando.slice(10)} -0300`);
  e.colunas([
    (x, l) => {
      e.page.drawLine({ start: { x, y: e.y }, end: { x: x + l, y: e.y }, thickness: 0.6 });
      e.y -= 3;
      e.texto(p.nome, { x, largura: l, negrito: true });
      e.texto(`${p.titulo} • ${p.registro}`, { x, largura: l });
      if (assinante.documento) e.texto(`CPF ${doc(assinante.documento)}`, { x, largura: l, tam: 7, cor: 0.3 });
    },
    (x, l) => {
      e.page.drawLine({ start: { x, y: e.y }, end: { x: x + l, y: e.y }, thickness: 0.6 });
      e.y -= 3;
      e.texto(c.nome, { x, largura: l, negrito: true });
      e.texto('Produtor', { x, largura: l });
    },
  ], 40);
  e.y -= 8;
  const chaveTxt = `Chave ${r.chavePdf}`;
  e.texto(chaveTxt, { x: (A4[0] - f.widthOfTextAtSize(chaveTxt, 7)) / 2, tam: 7, cor: 0.45 });
  return pdf;
}

/** Guarda o último PDF assinado da receita (receitaagro.receitas_pdf) */
export async function guardarPdf(idReceita: number, pdf: Buffer, assinante: string) {
  const agora = agoraISO().slice(0, 19).replace('T', ' ');
  await pool.query(
    `INSERT INTO receitas_pdf (servidor_id, receita_id, pdf, assinante, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE pdf = VALUES(pdf), assinante = VALUES(assinante), atualizado_em = VALUES(atualizado_em)`,
    [numeroServidor(), idReceita, pdf, assinante, agora, agora],
  );
}

/** PDF da receita assinado (PAdES/PKCS#7) com o certificado do profissional */
export async function receitaAssinada(dados: any, idProf: number): Promise<{ pdf: Buffer; titular: string }> {
  const c = await certificadoDo(idProf);
  if (!c) throw new BmapiError(`O profissional ${dados.profissional?.nome || ''} não tem certificado digital. Anexe o .pfx no cadastro de Profissionais.`);
  return { pdf: await assinarComPfx(dados, Buffer.from(c.arquivo), decifrar(String(c.senha))), titular: String(c.titular || '') };
}

export async function assinarComPfx(dados: any, arquivo: Buffer, senha: string): Promise<Buffer> {
  const info = lerPfx(arquivo, senha);
  const pdf = await montarPdf(dados, info);
  pdflibAddPlaceholder({
    pdfDoc: pdf,
    reason: `Receita agronômica ${dados.receita.numeroReceitaFull || dados.receita.numeroReceita}`,
    contactInfo: '',
    name: info.titular,
    location: `${dados.empresa.cidade}/${dados.empresa.uf}`,
    // Cadeia ICP-Brasil inteira vai na assinatura
    signatureLength: 16384,
  });
  const semAssinatura = Buffer.from(await pdf.save({ useObjectStreams: false }));
  return new SignPdf().sign(semAssinatura, new P12Signer(arquivo, { passphrase: senha }));
}
