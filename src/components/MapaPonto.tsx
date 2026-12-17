import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Loader2, Search } from 'lucide-react';
import { Modal } from './Modal';
import { AvisoErro } from './AvisoErro';
import { INPUT_CLASS } from '../utils/formStyles';
import { BTN_SECUNDARIO } from '../utils/listaStyles';

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const SC: L.LatLngTuple = [-27.25, -50.3];

/** Primeiro lugar de SC encontrado no OpenStreetMap (Nominatim) */
async function acharLugar(q: string): Promise<L.LatLngTuple | null> {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(`${q}, Santa Catarina`)}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const [p] = await r.json();
  return p ? [Number(p.lat), Number(p.lon)] : null;
}

/** Chave recusada ou Google fora do ar: segue com o mapa da Esri até recarregar a página */
let googleFalhou = false;
let google: Promise<any> | null = null;
function carregarGoogle(chave: string): Promise<any> {
  const w = window as any;
  return (google ??= new Promise((ok, falha) => {
    w.mapaGooglePronto = () => ok(w.google.maps);
    const js = document.createElement('script');
    js.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(chave)}&language=pt-BR&region=BR&loading=async&callback=mapaGooglePronto`;
    js.onerror = () => falha(new Error('script'));
    document.head.appendChild(js);
  }));
}

interface Mapa { irPara: (p: L.LatLngTuple) => void; remover: () => void }
type Criar = (el: HTMLElement, centro: L.LatLngTuple, temPonto: boolean, onClique: (lat: number, lon: number) => void) => Mapa;

const criarEsri: Criar = (el, centro, temPonto, onClique) => {
  // Sem zoom no duplo clique: o primeiro clique já escolhe o ponto
  const m = L.map(el, { doubleClickZoom: false }).setView(centro, temPonto ? 17 : 7);
  // No interior de SC a imagem vai até o zoom 18; acima disso o mapa amplia a do 18
  const camada = (nome: string, attribution = '') =>
    L.tileLayer(`${ESRI}/${nome}/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 20, maxNativeZoom: 18, attribution }).addTo(m);
  camada('World_Imagery', 'Imagens &copy; Esri, Maxar, Earthstar Geographics');
  camada('Reference/World_Transportation');
  camada('Reference/World_Boundaries_and_Places');
  L.control.scale({ imperial: false }).addTo(m);
  if (temPonto) L.circleMarker(centro, { radius: 8, color: '#fff', weight: 3, fillColor: '#dc2626', fillOpacity: 1, interactive: false }).addTo(m);
  m.on('click', (e) => { const p = e.latlng.wrap(); onClique(p.lat, p.lng); });
  return { irPara: (p) => m.setView(p, 14), remover: () => m.remove() };
};

const criarGoogle = (maps: any): Criar => (el, centro, temPonto, onClique) => {
  const em = ([lat, lng]: L.LatLngTuple) => ({ lat, lng });
  const m = new maps.Map(el, {
    center: em(centro), zoom: temPonto ? 17 : 7, mapTypeId: 'hybrid', tilt: 0, gestureHandling: 'greedy', draggableCursor: 'crosshair',
    // Clique em comércio abriria o balão do Google em vez de escolher o ponto
    clickableIcons: false, disableDoubleClickZoom: true, mapTypeControl: false, streetViewControl: false, fullscreenControl: false, scaleControl: true,
    cameraControl: false, zoomControl: true,
  });
  if (temPonto) new maps.Marker({ position: em(centro), map: m, clickable: false });
  m.addListener('click', (e: any) => onClique(e.latLng.lat(), e.latLng.lng()));
  return { irPara: (p) => { m.setCenter(em(p)); m.setZoom(14); }, remover: () => maps.event.clearInstanceListeners(m) };
};

/** Mapa de satélite (Google com chave; sem ela, Esri): o clique no ponto já devolve as coordenadas */
export const MapaPonto: React.FC<{
  latitude: number;
  longitude: number;
  chaveGoogle?: string;
  /** "LOCALIDADE (MUNICÍPIO)": onde abrir quando ainda não há coordenadas */
  localidade?: string;
  onEscolher: (latitude: number, longitude: number) => void;
  onFechar: () => void;
}> = ({ latitude, longitude, chaveGoogle, localidade, onEscolher, onFechar }) => {
  const div = useRef<HTMLDivElement>(null);
  const mapa = useRef<Mapa | null>(null);
  const escolher = useRef(onEscolher);
  escolher.current = onEscolher;
  const [comGoogle, setComGoogle] = useState(Boolean(chaveGoogle) && !googleFalhou);
  const [busca, setBusca] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  /** Vai ao primeiro lugar encontrado da lista */
  const irPara = async (lugares: string[]) => {
    setBuscando(true);
    try {
      for (const lugar of lugares) {
        const p = await acharLugar(lugar);
        if (p) return void mapa.current?.irPara(p);
      }
      setErro(`"${lugares[0]}" não foi encontrado no mapa. Procure pelo município ou arraste o mapa até o local.`);
    } catch {
      setErro('A busca de lugares não respondeu. Arraste o mapa até o local.');
    } finally {
      setBuscando(false);
    }
  };

  useEffect(() => {
    let vivo = true;
    const temPonto = Boolean(latitude && longitude);
    const montar = (criar: Criar) => {
      if (!vivo) return;
      mapa.current = criar(div.current!, temPonto ? [latitude, longitude] : SC, temPonto,
        (lat, lon) => escolher.current(Number(lat.toFixed(6)), Number(lon.toFixed(6))));
      if (temPonto || !localidade) return;
      const [, local, municipio] = localidade.match(/^(.*?)\s*\((.*)\)$/) || [];
      irPara(municipio ? [`${local}, ${municipio}`, municipio] : [localidade]);
    };
    const semGoogle = () => {
      googleFalhou = true;
      if (!vivo) return;
      setComGoogle(false);
      setErro('O Google não aceitou a chave do mapa ou está fora do ar. Abri o mapa da Esri no lugar.');
    };
    if (comGoogle) {
      // O Google chama esta função quando recusa a chave (inválida, sem faturamento ou endereço não liberado)
      (window as any).gm_authFailure = semGoogle;
      carregarGoogle(chaveGoogle!).then((maps) => montar(criarGoogle(maps))).catch(semGoogle);
    } else montar(criarEsri);
    return () => { vivo = false; mapa.current?.remover(); mapa.current = null; };
  }, [comGoogle]);

  const procurar = () => { if (busca.trim() && !buscando) { setErro(null); irPara([busca.trim()]); } };

  return (
    <Modal isOpen onClose={onFechar} title="Escolher no mapa" subtitle="Clique no local da aplicação: a latitude, a longitude e a altitude vão para a receita." size="2xl">
      {erro && <AvisoErro tom="alerta" mensagem={erro} onFechar={() => setErro(null)} />}
      <div className="flex gap-2">
        <input
          value={busca}
          maxLength={80}
          placeholder="Procurar município, localidade ou estrada em SC…"
          aria-label="Procurar lugar"
          onChange={(e) => setBusca(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); procurar(); } }}
          className={INPUT_CLASS}
        />
        <button type="button" onClick={procurar} disabled={buscando || !busca.trim()} className={BTN_SECUNDARIO}>
          {buscando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}Procurar
        </button>
      </div>
      <div key={comGoogle ? 'google' : 'esri'} ref={div} className="h-[62vh] rounded-md isolate z-0" style={{ cursor: 'crosshair' }} />
      <p className="text-[10px] text-stone-400 !mt-1">Busca de lugares © OpenStreetMap</p>
    </Modal>
  );
};
