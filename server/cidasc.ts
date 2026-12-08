import { consultar, consultarUm, executar, executarScript, lerMemo, BmapiError, sqlTexto, sqlInteiro, sqlNumero } from './bmapi.js';
import { lerRecConfig } from './cadastros.js';
import { semAcento, Progresso } from './util.js';

/**
 * Envio do receituário ao SIGEN da CIDASC (receita_e.exe, ufrmEnviarReceita.btnEnviarReceitaClick):
 *  1. Acesso/Login com authToken = base64("usuário:senha" do SIGEN do profissional);
 *  2. Receituario/Incluir (ou Receituario/Cancelar) com o JSON do layout_receita.json,
 *     na mesma sessão (cookie do login).
 * A URL vem de rec_config.url_ws (homologação ou produção, conforme o cliente).
 */

const s = (v: unknown) => String(v ?? '').trim();
const n = (v: unknown) => Number(v || 0);

/** Texto fixo de orientação do Delphi (qrReceitasPro.ORIENTACAO) */
const ORIENTACAO =
  'Realizar o manejo integrado de pragas e resistência. Adotar medidas favoráveis que visem a redução ou o ' +
  'controle populacional do problema fitossanitário compondo um programa de manejo integrado.';

/** Decimal com vírgula, como o SIGEN pede ("se decimal separar por vírgula") */
const virgula = (v: number, casas?: number) => (casas === undefined ? String(v) : v.toFixed(casas)).replace('.', ',');
const dataBR = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

/** csSituacao do Agrotoxico/Pesquisar: só LI (liberado) pode ser receitado em SC */
const SITUACOES: Record<string, string> = { LI: 'liberado', CA: 'cancelado', SU: 'suspenso' };
export const situacaoTexto = (sit: string) => SITUACOES[sit] || `situação "${sit}"`;

/** Mensagem de bloqueio quando o agrotóxico não está liberado na CIDASC; '' quando pode (ou sem a tabela baixada) */
export async function bloqueioCidasc(idCidasc: number): Promise<string> {
  if (!idCidasc) return '';
  const a = await consultarUm('SELECT NMMARCACOMERCIAL nome, CSSITUACAO sit FROM REC_DEFENSIVOS_CIDASC WHERE IDAGROTOXICO = :id', { id: idCidasc });
  const sit = s(a?.sit).toUpperCase();
  if (!sit || sit === 'LI') return '';
  return `${s(a.nome)} está ${situacaoTexto(sit)} na CIDASC e não pode ser receitado em SC. Como resolver: escolha outro produto; se o registro já foi liberado de novo, atualize em Tabelas CIDASC ("Atualizar do SIGEN").`;
}

/** Mensagens de erro: { Msg: [] } (400/401) ou { Data: { Msg: [] } } */
export function mensagens(corpo: any): string {
  const lista = corpo?.Msg ?? corpo?.Data?.Msg;
  return Array.isArray(lista) ? lista.map(String).join('\n') : '';
}

export async function chamar(url: string, init: RequestInit): Promise<{ status: number; corpo: any; texto: string; cookie: string }> {
  let resp: Response;
  try {
    resp = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000), headers: { 'Cache-Control': 'no-store, no-cache', Accept: 'application/json', ...init.headers } });
  } catch (err: any) {
    throw new BmapiError(`Não foi possível acessar o SIGEN da CIDASC (${err?.cause?.code || err?.message}).`, 503);
  }
  const texto = await resp.text();
  let corpo: any = null;
  try { corpo = JSON.parse(texto); } catch { /* HTML de erro do IIS */ }
  const cookie = (resp.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  return { status: resp.status, corpo, texto, cookie };
}

/** Acesso/Login com authToken = base64("usuário:senha"); devolve a sessão e o cookie para as chamadas seguintes */
export async function loginSigen(url: string, usuario: string, senha: string): Promise<{ sessao: string; cookie: string }> {
  const login = await chamar(`${url}/Acesso/Login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ authToken: Buffer.from(`${usuario}:${senha}`).toString('base64') }),
  });
  const sessao = s(login.corpo?.SessionID);
  if (login.status !== 200 || !sessao) {
    throw new BmapiError(
      `${mensagens(login.corpo) || `Falha no login do profissional no SIGEN (HTTP ${login.status}).`} ` +
      'Como resolver: confira o Usuário SIGEN e a Senha SIGEN do profissional em Profissionais (teste o mesmo login no site do SIGEN).',
    );
  }
  return { sessao, cookie: login.cookie };
}

/** Consistências do Delphi antes de transmitir; devolve os dados já prontos para o JSON */
async function montar(id: number, cancelar: boolean) {
  const r = await consultarUm(
    `SELECT A.ID id, A.NUMERO_RECEITA nr, A.NUMERO_RECEITA_FULL full, A.NUMERO_RECEITA_CIDASC cidasc, A.DATA data,
            A.CODIGO_IBGE ibge, A.NOME_PROPRIEDADE propriedade, A.ID_LOCALIDADE localidade, A.ID_TIPO_LOGRADOURO tipo,
            A.LOGRADOURO logradouro, A.NUMERO_LOGRADOURO numero, A.COMPLEMENTO_LOGRADOURO complemento, A.CEP_LOGRADOURO cep,
            A.ALTITUDE alt, A.LATITUDE lat, A.LONGITUDE lon, A.ID_CULTURA_CIDASC cultura, A.CANCELADO cancelado,
            A.CANCELADO_CIDASC cancelado_cidasc, E.CIDASC registro, P.NOME produtor, P.CPFCNPJ doc,
            T.SIGEN_CREASC crea, T.SIGEN_USUARIO usuario, T.SIGEN_SENHA senha
       FROM REC_RECEITAS A
       LEFT JOIN EMPRESAS E ON E.ID = A.ID_EMP
       LEFT JOIN PESSOAS P ON P.ID = A.ID_CLIENTE
       LEFT JOIN REC_PROFISSIONAIS T ON T.ID = A.ID_PROF
      WHERE A.ID = :id`,
    { id },
  );
  if (!r) throw new BmapiError('Receita não encontrada.', 404);

  // Sem JOIN com os tratamentos: dois defensivos de mesmo MAPA podem ter o mesmo ID de tratamento, e o produto
  // ia repetido ("Lista de diagnóstico duplicada")
  const produtos = await consultar(
    `SELECT A.ID id, A.ID_DEFENSIVO_CIDASC def, A.ID_PRAGA praga, A.ID_PRAGA_CIDASC praga_cidasc, A.ID_TRATAMENTO tratamento,
            A.ID_UN_CIDASC un_qtd, A.ID_UN_AREA_CIDASC un_area, A.ID_DOSE_UN_CIDASC un_dose, A.QTDADE qtd, A.AREA_HA area,
            A.DOSE dose, A.CARENCIA carencia, G.NOME praga_nome, G.NOME_CIENTIFICO praga_cientifico
       FROM REC_RECEITAS_PRO A
       LEFT JOIN REC_NOVOREC_PRAGAS G ON G.ID = A.ID_PRAGA
      WHERE A.ID_RECEITA = :id ORDER BY A.ID`,
    { id },
  );

  const erros: string[] = [];
  // Cada consistência já diz como resolver
  const erro = (msg: string, dica: string) => erros.push(`${msg} Como resolver: ${dica}`);
  if (!n(r.registro)) erro('Nr do registro da empresa na CIDASC inválido!', 'informe o registro CIDASC no cadastro da empresa no ERP.');
  if (!s(r.crea)) erro('Nr do CREA do profissional inválido!', 'preencha o "SIGEN CREA-SC" do profissional em Profissionais.');
  if (!s(r.usuario) || !s(r.senha)) erro('Usuário ou senha do profissional para o SIGEN inválido!', 'preencha "Usuário SIGEN" e "Senha SIGEN" do profissional em Profissionais.');
  if (!s(r.ibge)) erro('Código IBGE do município inválido!', 'corrija a cidade no cadastro do cliente e escolha o cliente de novo nos dados iniciais da receita.');
  if (!n(r.cultura)) erro('Código da cultura (CIDASC) inválido!', 'na tela Culturas, preencha o "ID CIDASC" da cultura da receita (confira o código na aba Culturas das Tabelas CIDASC).');
  if (!n(r.localidade)) erro('Código da localidade do endereço do produtor inválido!', 'escolha a Localidade nos dados iniciais da receita (se a lista estiver vazia, atualize as Tabelas CIDASC).');
  if (!n(r.tipo)) erro('Código do tipo do logradouro do produtor inválido!', 'escolha o Tipo de logradouro nos dados iniciais da receita.');
  // O SIGEN exige a georreferência (recusa zerada)
  if (!n(r.lat) || !n(r.lon)) erro('Latitude e longitude do local de aplicação não informadas!', 'nos dados iniciais, use "Escolher no Google Maps" ou "Colar coordenadas" (ou "Usar minha localização" se estiver na propriedade).');
  if (!n(r.alt)) erro('Altitude do local de aplicação não informada!', 'nos dados iniciais, clique em "Buscar altitude" depois de informar a latitude e a longitude.');
  if (!produtos.length) erro('Receita sem produtos.', 'inclua ao menos um produto na etapa Produtos.');

  const cfg = await lerRecConfig();
  const diagnosticos = [];
  for (const [i, p] of produtos.entries()) {
    const nr = `${i + 1}o.`;
    const modalidade = await lerMemo('SELECT MODO_APLICACAO FROM REC_NOVOREC_CULTURA_PRAGA_PRODUTO WHERE ID = :id', { id: p.tratamento });
    const precaucao = await lerMemo('SELECT PRECAUCOES_USO FROM REC_NOVOREC_CULTURA_PRAGA_PRODUTO WHERE ID = :id', { id: p.tratamento });
    if (!n(p.def)) erro(`ID (CIDASC) do ${nr} agrotóxico inválido!`, 'na tela Defensivos, use "Vincular CIDASC" no defensivo e depois altere o produto na receita (Finalizar) para gravar o código.');
    const bloqueio = cancelar ? '' : await bloqueioCidasc(n(p.def));
    if (bloqueio) erros.push(`${nr} produto: ${bloqueio}`);
    if (!n(p.un_qtd)) erro(`ID (CIDASC) da unidade adquirida do ${nr} agrotóxico inválida!`, 'altere o produto na receita e escolha a "UN a adquirir (CIDASC)".');
    if (!n(p.un_area)) erro(`ID (CIDASC) da unidade da área do ${nr} agrotóxico inválida!`, 'altere o produto na receita e escolha a "UN da área" (normalmente HA).');
    if (!n(p.un_dose)) erro(`ID (CIDASC) da unidade da dose do ${nr} agrotóxico inválida!`, 'altere o produto na receita e escolha a "UN da dose (CIDASC)".');
    const epi = await lerMemo('SELECT EPI FROM REC_NOVOREC_CULTURA_PRAGA_PRODUTO WHERE ID = :id', { id: p.tratamento });
    if (!modalidade.trim()) erro(`Modalidade da época do ${nr} produto está em branco!`, 'na tela Defensivos, use "Buscar tratamentos" no defensivo (ou preencha o modo de aplicação no tratamento) e envie de novo.');
    if (!epi.trim()) erro(`EPI do ${nr} produto está em branco!`, 'na tela Defensivos, use "Buscar tratamentos" no defensivo (ou preencha o EPI no tratamento) e envie de novo.');
    diagnosticos.push({
      cdAgrotoxico: String(n(p.def)),
      cdPraga: String(n(p.praga) ? n(p.praga_cidasc) : cfg.idPragaGenericaCidasc || 1561),
      cdUnidadeMedidaAdquirida: String(n(p.un_qtd)),
      cdUnidadeMedidaArea: String(n(p.un_area)),
      cdUnidadeMedidaDosagem: String(n(p.un_dose)),
      qtAdquirida: virgula(n(p.qtd)),
      qtArea: virgula(n(p.area)),
      qtDosagem: virgula(n(p.dose)),
      // Carência vem como "7 DIAS": o SIGEN aceita só o número
      nrIntervalo: s(p.carencia).match(/\d+/)?.[0] || '0',
      dsDiagnostico: semAcento(`${s(p.praga_nome)} (${s(p.praga_cientifico)})`),
      dsModalidadeEpoca: semAcento(modalidade.trim()),
      dsPrecaucao: semAcento(precaucao.trim()),
      dsOrientacao: semAcento(ORIENTACAO),
      dsEPI: semAcento(epi.trim()),
      dsOutros: '',
    });
  }
  if (erros.length) throw new BmapiError(erros.join('\n'));
  if (!cfg.urlWs) throw new BmapiError('URL do SIGEN da CIDASC não configurada (rec_config.url_ws). Como resolver: informe o endereço do SIGEN em Configurações.');

  return {
    r,
    url: cfg.urlWs.replace(/\/+$/, ''),
    corpo: {
      nrReceituario: s(r.full),
      dtEmissao: dataBR(s(r.data)),
      cdMunicipioIbge: s(r.ibge),
      nrDocumentoProdutor: s(r.doc).replace(/\D/g, ''),
      nmProdutor: s(r.produtor),
      nmPropriedade: s(r.propriedade),
      cdNomeComumEspecieVegetal: String(n(r.cultura)),
      endereco: {
        cdLocalidade: String(n(r.localidade)),
        cdTipoLogradouro: String(n(r.tipo)),
        dsLogradouro: s(r.logradouro),
        dsNumeroLogradouro: s(r.numero),
        dsComplementoLogradouro: s(r.complemento),
        nrCepLogradouro: s(r.cep).replace(/\D/g, ''),
      },
      // Altitude é número; latitude/longitude são texto com vírgula (como número o SIGEN responde "tem que ser informado")
      georreferenciamento: { nrAltitude: n(r.alt), nrLatitude: virgula(n(r.lat), 6), nrLongitude: virgula(n(r.lon), 6) },
      listaDiagnosticos: diagnosticos,
    },
  };
}

/** O SIGEN já tem um receituário com o número desta receita */
export class NumeroUsadoSigen extends BmapiError {}

/** Transmite (ou cancela) a receita no SIGEN; devolve a mensagem para o usuário */
export async function transmitirCidasc(id: number, cancelar = false): Promise<string> {
  const { r, url, corpo } = await montar(id, cancelar);
  if (!n(r.nr)) throw new BmapiError('Receita ainda sem número!');
  if (cancelar) {
    if (!n(r.cidasc)) throw new BmapiError('Receita ainda não foi enviada para a CIDASC.');
    if (s(r.cancelado_cidasc) === 'S') throw new BmapiError('Receita já cancelada na CIDASC.');
  } else if (n(r.cidasc)) {
    throw new BmapiError('Receita já enviada para a CIDASC.');
  }

  const { sessao, cookie } = await loginSigen(url, s(r.usuario), s(r.senha));

  const envio = await chamar(`${url}/Receituario/${cancelar ? 'Cancelar' : 'Incluir'}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(corpo),
  });

  if (cancelar) {
    if (envio.status !== 200) {
      throw new BmapiError(
        `${mensagens(envio.corpo) || `SIGEN recusou o cancelamento (HTTP ${envio.status}).`} ` +
        'Como resolver: consulte a receita no site do SIGEN para ver se ela ainda pode ser cancelada; se não puder, fale com a CIDASC.',
      );
    }
    await executar("UPDATE REC_RECEITAS SET CANCELADO_CIDASC = 'S' WHERE ID = :id", { id });
    return mensagens(envio.corpo) || 'Receita cancelada na CIDASC.';
  }

  if (envio.status !== 200) {
    const msg =
      envio.status === 404 ? 'Erro 404 - Nenhum registro encontrado! Como resolver: confira o endereço do SIGEN em Configurações.'
        : mensagens(envio.corpo) || `SIGEN recusou o envio (HTTP ${envio.status}).`;
    // "Este receituário já foi informado... Código no sistema NNN": o número do profissional já foi usado
    // por outra receita (outra base do mesmo profissional); quem chama renumera e envia de novo
    if (/C[óo]digo no sistema\D*\d+/i.test(envio.texto)) {
      throw new NumeroUsadoSigen(`${msg}
Como resolver: o número já foi usado no SIGEN por outra receita do profissional, assim como os seguintes. Envie de novo: o app tenta os próximos números.`);
    }
    // O SIGEN junta essa recusa ao texto da regra do campo IBGE, que confunde: explica o que corrigir
    if (/coordenadas inv[áa]lidas/i.test(msg)) {
      throw new BmapiError(
        `A latitude/longitude da receita (${n(r.lat)}; ${n(r.lon)}) não fica no município do cliente (IBGE ${s(r.ibge)}). ` +
        'Como resolver: corrija o local da aplicação nos dados iniciais da receita. "Usar minha localização" só serve quando você está na propriedade.',
      );
    }
    if (/unidade derivada incorreta/i.test(msg)) {
      throw new BmapiError(
        `${msg}
A UN da dose de um dos produtos não combina com a formulação do agrotóxico (líquido × sólido). ` +
        'Como resolver: altere o produto na receita e troque a UN da dose: produto líquido usa L ou mL (ex.: L/ha, mL/100 L), sólido usa kg ou g ' +
        '(ex.: kg/ha, g/100 L); confira o valor da dose na bula. Se a unidade já está certa, confira o vínculo CIDASC do defensivo na tela Defensivos.',
      );
    }
    throw new BmapiError(`${msg}
Como resolver: corrija na receita o dado indicado pelo SIGEN e envie de novo; se a mensagem não ficar clara, consulte a mesma receita no site do SIGEN.`);
  }

  const idReceituario = n(envio.corpo?.Data?.IdReceituario);
  if (!idReceituario) throw new BmapiError('Número do receituário retornado = 0 (verifique no SIGEN possível erro no cadastro do técnico).');
  await executar('UPDATE REC_RECEITAS SET NUMERO_RECEITA_CIDASC = :nr, SESSIONID = :sess WHERE ID = :id', { nr: idReceituario, sess: sessao, id });
  return `Receita enviada à CIDASC: nº ${idReceituario}.`;
}

/**
 * Tabelas da CIDASC (ufrmAtualizar), pelos Pesquisar do SIGEN, que não pedem login. Baixa todas
 * antes de mexer na base e só então esvazia e grava cada uma, como o Delphi (mesmos campos, tamanhos
 * e acertos de texto). O MAPA fica só com dígitos e sem zeros à esquerda (IntToStr(StrToInt(SoNumeros))).
 * Localidades: SC e as outras UFs que já estão na tabela (no Delphi vinham do ufs_localidades.txt).
 */
export async function atualizarTabelasCidasc(progresso: Progresso = () => {}): Promise<Record<string, string | number>> {
  const cfg = await lerRecConfig();
  if (!cfg.urlWs) throw new BmapiError('URL do SIGEN da CIDASC não configurada (rec_config.url_ws).');
  const url = cfg.urlWs.replace(/\/+$/, '');
  const lista = async (recurso: string, chave: string, rotulo: string) => {
    progresso(`Baixando ${rotulo} do SIGEN`);
    const r = await chamar(`${url}/${recurso}`, { method: 'GET' });
    const itens = r.corpo?.[chave];
    if (r.status !== 200 || !Array.isArray(itens) || !itens.length) {
      throw new BmapiError(mensagens(r.corpo) || `O SIGEN não devolveu ${rotulo} (HTTP ${r.status}).`);
    }
    return itens as any[];
  };
  const maiusculo = (v: unknown, tam: number) => sqlTexto(semAcento(s(v)).toUpperCase(), tam);
  /** AcertaUnidade do Delphi: minúsculas e sem espaço em volta da barra */
  const unidade = (v: unknown) => semAcento(s(v)).toLowerCase().replace(/ \//g, '/').replace(/\/ /g, '/');

  const ufs = (await consultar('SELECT UF uf FROM PESSOASLOCALIDADESRECEITA GROUP BY UF'))
    .map((r) => s(r.uf).toUpperCase()).filter((uf) => /^[A-Z]{2}$/.test(uf) && uf !== 'SC');
  const localidades = (await lista('LocalidadeDeSantaCatarina/Pesquisar', 'localidades', 'as localidades de SC')).map((l) => ({ ...l, uf: 'SC' }));
  for (const uf of ufs) {
    localidades.push(...(await lista(`LocalidadeOutrosEstados/Pesquisar?sgUF=${uf}`, 'localidades', `as localidades de ${uf}`)).map((l) => ({ ...l, uf })));
  }

  // Na ordem das abas da tela; cada uma: tabela, rótulo e os INSERTs
  const tabelas: { chave: string; tabela: string; rotulo: string; insert: string[] }[] = [
    {
      chave: 'agrotoxicos', tabela: 'REC_DEFENSIVOS_CIDASC', rotulo: 'os agrotóxicos',
      insert: (await lista('Agrotoxico/Pesquisar?nrRegistroMapa=', 'agrotoxicos', 'os agrotóxicos')).map((a) =>
        `INSERT INTO REC_DEFENSIVOS_CIDASC (IDAGROTOXICO, NRREGISTROMAPA, NMMARCACOMERCIAL, CSSITUACAO)
          VALUES (${sqlInteiro(n(a.idAgrotoxico))}, ${sqlTexto(s(a.nrRegistroMapa).replace(/\D/g, '').replace(/^0+(?=\d)/, '') || '0', 15)},
                  ${maiusculo(a.nmMarcaComercial, 50)}, ${maiusculo(a.csSituacao, 10)})`),
    },
    {
      chave: 'culturas', tabela: 'REC_CULTURAS_CIDASC', rotulo: 'as culturas',
      insert: (await lista('Cultura/Pesquisar', 'culturas', 'as culturas')).map((c) =>
        `INSERT INTO REC_CULTURAS_CIDASC (IDNOMECOMUMESPECIEVEGETAL, NMCOMUMESPECIEVEGERAL)
          VALUES (${sqlInteiro(n(c.idNomeComumEspecieVegetal))}, ${maiusculo(c.nmComumEspecieVegetal, 50)})`),
    },
    {
      chave: 'pragas', tabela: 'REC_PRAGAS_CIDASC', rotulo: 'as pragas',
      insert: (await lista('Praga/Pesquisar', 'pragas', 'as pragas')).map((g) =>
        `INSERT INTO REC_PRAGAS_CIDASC (IDPRAGA, NMCIENTIFICOPRAGA) VALUES (${sqlInteiro(n(g.idPraga))}, ${sqlTexto(semAcento(s(g.nmCientificoPraga)), 80)})`),
    },
    {
      chave: 'localidades', tabela: 'PESSOASLOCALIDADESRECEITA', rotulo: 'as localidades',
      insert: localidades.map((l) =>
        `INSERT INTO PESSOASLOCALIDADESRECEITA (ID, UF, CODIGO_IBGE, MUNICIPIO, LOCALIDADE)
          VALUES (${sqlInteiro(n(l.idLocalidade))}, ${sqlTexto(l.uf, 2)}, ${sqlTexto(s(l.nrCodigoIBGE), 7)},
                  ${maiusculo(l.nmMunicipio, 40)}, ${maiusculo(l.nmlocalidade, 50)})`),
    },
    {
      chave: 'logradouros', tabela: 'PESSOASTIPOSLOGRADOUROS', rotulo: 'os tipos de logradouro',
      insert: (await lista('TipoLogradouro/Pesquisar', 'tipos', 'os tipos de logradouro')).map((t) =>
        `INSERT INTO PESSOASTIPOSLOGRADOUROS (ID, DESCRICAO) VALUES (${sqlInteiro(n(t.idTipoLogradouro))}, ${maiusculo(t.nmTipoLogradouro, 25)})`),
    },
    {
      chave: 'unidades', tabela: 'REC_UN_CIDASC', rotulo: 'as unidades de medida',
      insert: (await lista('UnidadeMedida/Pesquisar', 'UnidadeMedidas', 'as unidades de medida')).map((u) =>
        `INSERT INTO REC_UN_CIDASC (ID, SGUNIDADEMEDIDA, DSUNIDADEMEDIDA)
          VALUES (${sqlInteiro(n(u.idUnidadeMedida))}, ${maiusculo(u.sgUnidadeMedida, 10)}, ${maiusculo(u.dsUnidadeMedida, 20)})`),
    },
    {
      chave: 'derivadas', tabela: 'PRODUTOSUNDERIVADAS', rotulo: 'as unidades derivadas',
      insert: (await lista('UnidadeDerivada/Pesquisar', 'unidades', 'as unidades derivadas')).map((u) =>
        `INSERT INTO PRODUTOSUNDERIVADAS (ID, ID_CIDASC, ID_CIDASC_UN_EMPREGADA, ID_CIDASC_UN_APLICACAO, UN, DESCRICAO)
          VALUES (${sqlInteiro(n(u.idUnidadeDerivada))}, ${sqlInteiro(n(u.idUnidadeDerivada))}, ${sqlInteiro(n(u.cdUnidadeEmpregada))},
                  ${sqlInteiro(n(u.cdUnidadeAplicacao))}, ${sqlTexto(unidade(u.sgGrandeza), 20)}, ${sqlTexto(semAcento(s(u.dsGrandeza)), 30)})`),
    },
    {
      chave: 'embalagens', tabela: 'REC_UN_MEDIDAS_CIDASC', rotulo: 'as embalagens (agrotóxico medida)',
      insert: (await lista('AgrotoxicoMedida/Pesquisar', 'agrotoxicoMedida', 'as embalagens')).map((m) =>
        `INSERT INTO REC_UN_MEDIDAS_CIDASC (ID, IDAGROTOXICOMEDIDA, NRVALORUNITARIO, DSDESCRICAO)
          VALUES (${sqlInteiro(n(m.idAgrotoxicoMedida))}, ${sqlInteiro(n(m.idAgrotoxicoMedida))}, ${sqlNumero(Number(m.nrValorUnitario) || 0)},
                  ${sqlTexto(s(m.dsDescricao), 20)})`),
    },
  ];

  const total: Record<string, string | number> = { ambiente: /homologacao/i.test(url) ? 'homologação' : 'produção' };
  for (const t of tabelas) {
    await executar(`DELETE FROM ${t.tabela}`);
    await executarScript(t.insert, (f, tot) => progresso(`Gravando ${t.rotulo}`, f, tot));
    total[t.chave] = t.insert.length;
  }
  return total;
}
