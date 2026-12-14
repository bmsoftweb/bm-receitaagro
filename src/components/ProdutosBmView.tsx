import React, { useEffect, useMemo, useState } from 'react';
import { Search, RefreshCw, Inbox, ChevronRight, Link2 } from 'lucide-react';
import { get } from '../services/api';
import { INPUT_CLASS, FIELD_WRAPPER_CLASS } from '../utils/formStyles';
import { PAINEL, BARRA, BARRA_INFO, BTN_SECUNDARIO, GRADE_AREA, TABELA, TH, TH_INDICADOR, TH_ACOES, TR, TD, TD_INDICADOR, TD_ACOES, INDICADOR, TD_VAZIO } from '../utils/listaStyles';
import { AvisoErro } from './AvisoErro';
import { usePaginacao } from './Paginacao';
import { Modal } from './Modal';
import { BotaoAcao, Vazio } from './MenuAcoes';

interface ProdutoBm {
  id: number; descricao: string; marca: string; un: string; ativo: boolean;
  defensivos: { nome: string; mapa: string; idDef: number; idNovorec: number; idCidasc: number }[];
}

const SELECT = `${INPUT_CLASS} ${FIELD_WRAPPER_CLASS} w-36`;

/** Defensivo(s) do receituário a que o produto do BM está associado */
const DefensivosModal: React.FC<{ produto: ProdutoBm; onFechar: () => void }> = ({ produto, onFechar }) => (
  <Modal isOpen onClose={onFechar} title="Defensivo associado" subtitle={`${produto.id} • ${produto.descricao}`} size="lg">
    <table className={TABELA}>
      <thead>
        <tr>
          <th className={`${TH} text-left`}>Defensivo</th>
          <th className={`${TH} text-left w-24`}>MAPA</th>
          <th className={`${TH} text-right w-28`}>Cód. receituário</th>
          <th className={`${TH} text-right w-24`}>Cód. CIDASC</th>
        </tr>
      </thead>
      <tbody>
        {produto.defensivos.map((d) => (
          <tr key={d.idDef} className={TR}>
            <td className={TD}>{d.nome}</td>
            <td className={`${TD} font-mono`}>{d.mapa || '–'}</td>
            <td className={`${TD} text-right font-mono`}>{d.idNovorec || '–'}</td>
            <td className={`${TD} text-right font-mono`}>{d.idCidasc || <span className="text-rose-600">sem código</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </Modal>
);

/** Produtos do BM marcados como de receita, com o defensivo do receituário a que cada um está associado */
export const ProdutosBmView: React.FC = () => {
  const [linhas, setLinhas] = useState<ProdutoBm[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [associado, setAssociado] = useState('');
  const [situacao, setSituacao] = useState('S');
  const [vendo, setVendo] = useState<ProdutoBm | null>(null);

  const carregar = async () => {
    try {
      setCarregando(true);
      setLinhas(await get<ProdutoBm[]>('/api/produtos-bm'));
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  };
  useEffect(() => { carregar(); }, []);

  const filtradas = useMemo(() => {
    const q = busca.trim().toUpperCase();
    return linhas.filter((p) =>
      (!situacao || p.ativo === (situacao === 'S'))
      && (!associado || (p.defensivos.length > 0) === (associado === 'S'))
      && (!q || [p.id, p.descricao, p.marca, ...p.defensivos.flatMap((d) => [d.nome, d.mapa])].join(' ').toUpperCase().includes(q)));
  }, [linhas, busca, associado, situacao]);
  const paginacao = usePaginacao(filtradas, `${busca}|${associado}|${situacao}`);

  return (
    <div className={PAINEL}>
      <div className={BARRA}>
        <div className={BARRA_INFO}>{carregando ? 'Carregando…' : `${filtradas.length} de ${linhas.length} produto(s) de receita`}</div>
        <div className="flex items-center gap-2.5 shrink-0">
          {paginacao.seletor}
          <select value={associado} onChange={(e) => setAssociado(e.target.value)} title="Associados a um defensivo" className={SELECT}>
            <option value="">Associados: todos</option>
            <option value="S">Associados</option>
            <option value="N">Sem defensivo</option>
          </select>
          <select value={situacao} onChange={(e) => setSituacao(e.target.value)} title="Situação do produto no BM" className={SELECT}>
            <option value="S">Ativos</option>
            <option value="N">Inativos</option>
            <option value="">Ativos e inativos</option>
          </select>
          <div className="relative w-52 sm:w-64 shrink-0">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400 pointer-events-none" />
            <input type="text" value={busca} onChange={(e) => setBusca(e.target.value)} onFocus={(e) => e.target.select()} placeholder="Buscar…" className={`${INPUT_CLASS} ${FIELD_WRAPPER_CLASS} pl-9`} />
          </div>
          <button type="button" onClick={carregar} disabled={carregando} title="Recarregar" className={BTN_SECUNDARIO}>
            <RefreshCw className={`w-3.5 h-3.5 ${carregando ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro(null)} className="mx-4 my-3 shrink-0" />}

      <div className={GRADE_AREA}>
        <table className={TABELA}>
          <thead className="sticky top-0 z-10">
            <tr>
              <th className={TH_INDICADOR} />
              <th className={`${TH} text-right w-24`}>Código</th>
              <th className={`${TH} text-left`}>Descrição</th>
              <th className={`${TH} text-left`}>Marca</th>
              <th className={`${TH} text-center w-16`}>Un.</th>
              <th className={`${TH} text-left`}>Defensivo associado</th>
              <th className={`${TH} text-left w-24`}>MAPA</th>
              <th className={`${TH} text-center w-16`}>Ativo</th>
              <th className={TH_ACOES}>Ações</th>
            </tr>
          </thead>
          <tbody>
            {paginacao.visiveis.map((p) => (
              <tr key={p.id} className={TR}>
                <td className={TD_INDICADOR}><ChevronRight className={INDICADOR} /></td>
                <td className={`${TD} text-right font-mono`}>{p.id}</td>
                <td className={TD}>{p.descricao}</td>
                <td className={TD}>{p.marca}</td>
                <td className={`${TD} text-center`}>{p.un}</td>
                <td className={TD}>
                  {p.defensivos.length
                    ? p.defensivos.map((d) => d.nome).join(' • ')
                    : <span className="text-stone-400">sem defensivo</span>}
                </td>
                <td className={`${TD} font-mono`}>{p.defensivos.map((d) => d.mapa).join(' • ')}</td>
                <td className={`${TD} text-center`}>{p.ativo ? 'Sim' : 'Não'}</td>
                <td className={TD_ACOES}>
                  {p.defensivos.length
                    ? <BotaoAcao icone={Link2} titulo="Defensivo" descricao="ver o defensivo associado" onClick={() => setVendo(p)} />
                    : <Vazio icone={Link2} titulo="Defensivo" />}
                </td>
              </tr>
            ))}
            {!carregando && !filtradas.length && (
              <tr><td colSpan={9} className={TD_VAZIO}><Inbox className="w-6 h-6 mx-auto mb-2" />Nenhum produto.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {paginacao.rodape}
      {vendo && <DefensivosModal produto={vendo} onFechar={() => setVendo(null)} />}
    </div>
  );
};
