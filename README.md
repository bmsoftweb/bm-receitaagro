# ReceitaAgro — Receituário Agronômico

Conversão para web do sistema Delphi de receituário (`D:\bmsoft\receita`): receitas
agronômicas, compêndio de defensivos do **Novo Receituário Agronômico** e cadastros, sobre o
ERP em DBISAM, pela **bmAPI**.

Mesmo stack do crmWeb / ProduçãoLite: Express + Vite (middleware) + React 19 + Tailwind 4 +
lucide-react + mysql2.

## Rodando

```bash
npm install
cp .env.example .env      # preencha MYSQL_USER / MYSQL_PASSWORD / SESSION_SECRET
npm run dev               # http://localhost:3000
```

O MySQL guarda apenas o cadastro de servidores da bmAPI (`bmapi.servidores`): o número
digitado no login informa a URL, a porta e o token (X-API-Key) do cliente. Os dados ficam
no DBISAM do cliente, acessados só pelo servidor Node.

Configuração por cliente (em `servidores.config` ou no `.env`):

| Chave | Uso |
|---|---|
| `ID_EMPRESA` | Empresa das ARTs, profissionais, receitas e estoque |
| `EXIGE_CIDASC_IMPRESSAO` | `S` (padrão): só imprime receita já transmitida à CIDASC |
| `GOOGLE_MAPS_KEY` | Chave da Maps JavaScript API para o "Escolher no mapa"; vazia, usa o mapa da Esri |

O token do Novo Receituário vem de `rec_config.tokenId_novorec` e nunca vai ao navegador.

## Telas

| Tela | Delphi | O que faz |
|---|---|---|
| Receitas | ufrmReceitas | Lista, cabeçalho (ART, cliente, localidade, geolocalização), assistente do produto (defensivo → cultura → praga → tratamento → dose), cancelamento e impressão |
| Defensivos | ufrmDefensivosNovo, ufrmProBM, ufrmProCIDASC | Compêndio, produtos do ERP associados, vínculo CIDASC, tratamentos com os 8 textos, atualização pela API |
| Culturas / Pragas | ufrmCulturasNovo, ufrmPragasNovo | Nome, nome científico e vínculo com a tabela da CIDASC |
| Profissionais | ufrmProf | Dados, código CIDASC, SIGEN e responsável legal |
| ARTs | ufrmArts | Limite de receitas, numeração e ativação |
| Observações / Diagnósticos | ufrmObs, ufrmDiagnosticos | Textos prontos usados na receita |
| Clientes | ufrmClientes | PESSOAS; só consulta quando `rec_config.usa_bmsoft = 'S'` |

Regras de cálculo (dose, quantidade, área, numeração, chave do PDF) ficam em
`shared/receita.ts`, usadas pela tela e conferidas de novo no servidor. Conferência:
`npx tsx scripts/teste-receita.ts`.

## Não convertido

- Assinatura digital com PFX (Chilkat), envio do PDF por FTP e QR code: a impressão é pelo
  navegador e mostra a chave do PDF em texto.
- Impressão matricial, Zerar Estoque e Gerar Padrões.
- Telas do compêndio antigo (ufrmDefensivos, ufrmCompendio, PesqDef, PesqPraga) e as tabelas
  ainda protegidas por senha (`REC_CULTURAS_PRAGAS_PRODUTOS`, `REC_UFS_RESTRICOES` e afins).

## Histórico

### 0.0.44
- Assinatura digital da receita com o certificado A1 (.pfx) do profissional: anexado no cadastro de Profissionais (senha
  guardada criptografada) e guardado no MySQL central (`receitaagro.profissionais_certificados`).
- Imprimir com certificado: gera o PDF, assina, guarda (`receitaagro.receitas_pdf`), baixa e manda imprimir; sem certificado,
  continua a impressão da tela. Ícone "Assinar" nas ações das receitas (assina, baixa e guarda, sem imprimir).
- Selo "Documento assinado digitalmente" no PDF, acima da linha de assinatura do técnico.
- Buscar tratamentos de todos os defensivos: por padrão só os que mudaram no compêndio desde a última busca.

### 0.0.43
- UN a adquirir (CIDASC) compatível com a UN da dose: dose em peso aceita G, KG, MG ou T; em volume, L, ML e afins;
  em contagem (armadilhas, pastilhas, sachês…), UN. A lista só mostra as que combinam e a unidade se ajusta ao escolher
  o tratamento ou trocar a UN da dose.

### 0.0.42
- Escolher no mapa: janela com mapa de satélite dentro da receita; um clique no local preenche latitude, longitude e altitude.
  Abre no ponto da receita ou na localidade do cliente e tem busca de município, localidade ou estrada em SC.
- Mapa do Google com a chave `GOOGLE_MAPS_KEY` (no `.env`, na Vercel ou no `servidores.config`); sem chave, ou com a chave
  recusada, usa o satélite da Esri.

### 0.0.41
- Buscar altitude: voltou a funcionar, agora pelo OpenTopoData, com o open-elevation de reserva; se os dois
  falharem, avisa e mantém o valor do campo, em vez de preencher 0.

### 0.0.40
- De-para do compêndio: culturas de formigueiro ("Formigueiros (quenquenzeiros)", "uso em formigueiros")
  casam com a cultura FORMIGAS (iscas formicidas).

### 0.0.39
- Receita: tratamento cuja bula não fixa carência em dias (N.D./UNA) traz a carência "NÃO DETERMINADA"
  em vez de deixar em branco; o assistente mostra "carência não determinada" em vez de "0 dias".

### 0.0.38
- Layout no padrão BMsoft: campos com moldura arredondada e barra à esquerda (âmbar obrigatório, verde opcional),
  fundo azul fraco e foco com moldura de 2px; selects com lista arredondada e seta em chevron.
- Avisos de erro flutuando no canto inferior direito, por cima de tudo (o toast de sucesso na mesma pilha).
- Barra de status no rodapé: versão, base, filial e usuário.
- Buscar tratamentos percorre os defensivos em ordem de nome, como a lista.
- Produtos do BM: selects da barra mais largos (o texto não corta).

### 0.0.37
- Produtos do BM: coluna Ações com o ícone que mostra o defensivo associado (nome, MAPA, código no receituário
  e código CIDASC); sem defensivo, o ícone fica apagado no lugar.

### 0.0.36
- Nova tela Produtos do BM (menu Receituário): só os produtos de receita, com o defensivo associado a cada um
  e filtros de associação e situação.
- Defensivos: a coluna "Produto ERP" virou "Associado", com um check nos defensivos que têm produto do ERP.

### 0.0.35
- Produtos do ERP do defensivo: o Salvar não dá mais "já está associado"; o produto que estava em outro
  defensivo sai de lá e fica no defensivo da tela.

### 0.0.34
- Produtos do ERP do defensivo: o Salvar move para o defensivo atual o produto preso a uma linha do sistema
  antigo (sem defensivo do compêndio) do mesmo MAPA ("01803" = "1803"), em vez de dar "já está associado".
- Extração das bulas: dose que muda por praga vira um grupo por dose (antes ficava só na observação), aceita a
  dose por 100 L quando é a única e não cria grupo sem tratamento.

### 0.0.33
- Buscar tratamentos (compêndio próprio): a praga ou cultura que já estava na base do cliente sem ID CIDASC recebe
  o código do compêndio, quando ele foi ligado depois (as bases que estavam fora do ar se corrigem sozinhas).

### 0.0.32
- Buscar tratamentos (compêndio próprio): o tratamento que já estava na base também passa a ter a cultura e a praga
  atualizadas, para a correção do de-para chegar ao cliente (ex.: DEORO no fumo, que estava na praga FUMO, sem ID CIDASC).

### 0.0.31
- Envio à CIDASC: o produto não vai mais repetido quando dois defensivos de mesmo registro MAPA têm tratamentos
  com o mesmo ID (o SIGEN recusava com "Lista de diagnóstico duplicada").
- Atualizar tratamento: a limpeza dos tratamentos antigos apaga só os do próprio defensivo.
- Extração das bulas: dose em pastilhas, comprimidos ou sachês é calculada em gramas de produto comercial.

### 0.0.30
- Carga do compêndio: AgroAPI da Embrapa fora do ar não derruba mais a fase `produtos` (tenta de novo) nem
  descarta a extração já paga (grava sem medir a cobertura).
- Bulas do AGROFIT com "&" no nome do arquivo baixam (davam HTTP 400).
- Bulas em Word (.doc/.docx) são aceitas: a Claude lê o texto extraído; na tela do compêndio a bula é baixada.

### 0.0.29
- Carga do compêndio: produto sem bula no AGROFIT procura a bula pelo nome nas listas da ADAPAR (fase `adapar`,
  também na atualização completa); a fase `produtos` não apaga mais esse endereço.
- Extração confere o registro MAPA impresso na bula e recusa a bula de outro registro.

### 0.0.28
- Movimento CIDASC: botão Completar, que inclui no movimento aberto os lançamentos do período dele ainda fora
  de movimento (ex.: itens excluídos), sem precisar gravar um movimento novo.
- Gerar movimento não descarta mais o lançamento cujo produto do ERP não é o gravado no defensivo (várias
  embalagens no mesmo defensivo); com o produto ligado a mais de um defensivo, sai uma linha só por lançamento.

### 0.0.27
- Corrigido o erro "Duplicate key ... REC_NOVOREC_DEFENSIVOS" ao incluir produto na receita e no Atualizar catálogo:
  produto do compêndio que mudou de registro MAPA (ou teve o MAPA trocado no vínculo CIDASC) não é mais inserido de novo.

### 0.0.26
- Impressão da receita não sai mais com uma folha em branco a mais: o app por trás deixava de aparecer, mas ainda ocupava altura no papel.

### 0.0.25
- Dicas (tooltips) no padrão BMsoft em todo o app: caixa escura com seta no lugar da dica nativa do navegador.
- A receita em digitação não se perde ao trocar de aba.

### 0.0.24
- Produtos do ERP do defensivo: o Salvar dava erro de sintaxe do DBISAM (subconsulta no SET do UPDATE);
  vínculo de produto com defensivo que não existe mais não bloqueia (é apagado), e o aviso de
  "já está associado" identifica o defensivo sem produto do compêndio pelo id e MAPA.
- Nova receita: ao escolher o cliente, latitude/longitude/altitude passam a ser sempre as da última
  receita dele (ou ficam zeradas), como no receituário Delphi; antes só preenchia se estivessem vazias.

### 0.0.23
- bmAPI nova: o bloqueio (403) agora mostra o motivo que a bmAPI devolve, e não mais sempre
  "somente leitura". O Movimento CIDASC, a ligação de defensivos e a limpeza de duplicados usam
  tabelas MEMORY, scripts e SELECT ... INTO: precisam do BMapi.exe que libera isso para token com
  allowWrite e sem TABELAS_LIBERADAS.
- docs/tabelas-erp-bmapi.pdf: as 41 tabelas do ERP que o app usa pela bmAPI.

### 0.0.22
- De-para do compêndio: o Confirmar não aceita mais linha sem correspondência (marcava como conferida
  e escondia a pendência); para essas, usar o Editar e escolher a cultura/praga do catálogo.

### 0.0.21
- Lista de receitas: a seta no começo da linha abre os produtos da receita (defensivo, praga, dose,
  calda, aplicações, área, quantidade e carência) para conferir sem abrir a receita.

### 0.0.20
- Envio à CIDASC: quando o SIGEN responde que o número da receita já foi informado (usado por outra
  receita do mesmo profissional, em outra base), a receita pula para o próximo número e é reenviada
  sozinha. Antes gravava nela o código CIDASC da outra receita.

### 0.0.19
- Assistente do produto mais rápido: escolher o defensivo só regrava os tratamentos quando a bula, os
  tratamentos ou o de-para do compêndio mudaram desde a última sincronização (de ~15 s para ~0,1 s).

### 0.0.18
- O app passou a se chamar ReceitaAgro (título, manifesto, pacote, `ReceitaAgro.exe`). As chaves de
  sessão e tema do navegador migram sozinhas, sem deslogar ninguém.
- Banco do compêndio renomeado de `receitaweb` para `receitaagro` (`scripts/renomear_banco_receitaagro.sql`).
- Atualização do compêndio central num clique: `scripts/Atualizar compendio.cmd` roda produtos, bulas,
  tratamentos, textos e de-para em sequência, com etapa e percentual na janela e log em `scripts/logs`.
- Bula relida mantém conferidos os tratamentos que voltaram iguais e relê EPI e precauções quando o PDF
  muda. Falha de download (site do AGROFIT fora do ar) não marca como erro a bula já gravada.

### 0.0.17
- Compêndio próprio: as bulas do AGROFIT são lidas pela Claude (`scripts/carga-compendio.ts`) e gravadas
  no MySQL `receitaweb` (tabelas em `scripts/compendio_mysql.sql`), com tratamentos, EPI, precauções,
  local de aplicação e antídoto. Virou o padrão de todo o app (receita, Atualizar catálogo, Buscar
  tratamentos e lista de tratamentos dos Defensivos); `COMPENDIO_PROPRIO=N` no `servidores.config`
  volta o cliente para a API do Novo Receituário, que continua no código.
- De-para das culturas e pragas da bula para o catálogo (`scripts/depara-compendio.ts`) e tela
  "De-para do compêndio" para acertar o que não casou.
- Tela "Conferência das bulas" para conferir dose e carência de cada tratamento com a bula, só para
  administradores dos servidores em `COMPENDIO_SERVIDORES`. Tratamento ainda não conferido aparece
  com aviso na receita.
- Produtos que só existem no compêndio ganham a linha em REC_DEFENSIVOS com o código CIDASC pelo
  registro MAPA. Defensivos e tratamentos incluídos à mão ficam fora das faixas de IDs do compêndio.
- Conexões MySQL ociosas fechadas antes de serem reaproveitadas (ECONNRESET no login).

### 0.0.16
- Atualizar da API: quando o site do Novo Receituário bloqueia o acesso por alguns minutos (página do
  Cloudflare, HTTP 403/429, normalmente por muitas consultas seguidas), o aviso diz isso e orienta a
  esperar, em vez de dizer que o token foi recusado.

### 0.0.15
- Erros do envio da receita à CIDASC com "Como resolver": cada consistência diz a tela e o campo a
  corrigir, e as recusas do SIGEN (login, receita já enviada, cancelamento, 404 e demais) trazem a
  orientação.
- Movimento CIDASC: cada recusa do SIGEN mostra na grade e no aviso do envio o que corrigir (item já
  lançado, produto sem vínculo, embalagem, venda sem receita, devolução sem a nota de origem, lote sem
  entrada ou sem saldo, data anterior ao ajuste, tipo de operação, compra sem lote).
- Aviso de erro com dica só fecha no "x"; os demais continuam fechando sozinhos em 10 segundos.

### 0.0.14
- Defensivos: botão Buscar tratamentos para todos os defensivos ativos de uma vez, com barra de
  progresso e botão Parar (um produto por chamada; o que já foi feito fica gravado).
- Produto da receita: aviso quando a UN da dose não combina com a UN a adquirir (líquido × sólido),
  que o SIGEN recusa com "Unidade Derivada incorreta para a formulação do agrotóxico", com botão para
  usar a unidade sugerida. O assistente já escolhe a unidade compatível e a mensagem do SIGEN explica
  o que corrigir.

### 0.0.13
- Coluna indicadora (">") nas grades das Tabelas CIDASC, como nas outras listas.

### 0.0.12
- Tabelas CIDASC com todas as tabelas que vêm do SIGEN (TfrmAtualizar): agrotóxicos, culturas,
  pragas, localidades, tipos de logradouro, unidades de medida, unidades derivadas e embalagens.
- Paginação nas grades (cadastros, Tabelas CIDASC, Receitas e Movimentos): registros por página
  no cabeçalho e navegação no rodapé, como no crmWeb.

### 0.0.11
- Nova opção Tabelas CIDASC no menu Compêndio: atualiza agrotóxicos, culturas e pragas pelo SIGEN
  (com barra de progresso) e mostra cada tabela numa aba para conferência, com pesquisa.
- O botão Tabelas CIDASC saiu da tela de Defensivos.

### 0.0.10
- Atualizar da API grava o código CIDASC que vem da API em produtos, culturas e pragas; MAPA e nome
  ficam só para quem vem sem código, e o vínculo manual continua valendo.
- Atualizar da API só com o que mudou desde a última vez (`dhalt__gte`), quando existir a coluna
  `REC_CONFIG.DATA_CATALOGO_NOVOREC`; sem ela (ou sem data) baixa tudo.
- Corrigido o erro "Error creating table handle" na ligação dos defensivos pelo registro MAPA.
- Buscar tratamentos e o passo de pragas do assistente pelo `relacoes/simple`: segundos em vez de
  minutos (uma consulta por praga).
- Botão "Tabelas CIDASC" nos Defensivos: baixa do SIGEN os agrotóxicos, culturas e pragas da CIDASC.
- Modal com barra de progresso no Atualizar da API e nas Tabelas CIDASC.

### 0.0.9
- Versão do sistema no rodapé da tela de login.
- Atualizar da API (Defensivos): só liga pelo registro MAPA quando ele é de um produto só (na API e
  na tabela da CIDASC) e não sobrescreve vínculos existentes; deixava de criar linhas repetidas.
- Receita usa a linha do defensivo com código CIDASC (ou o agrotóxico de MAPA único na CIDASC).
- Botão "Limpar duplicados" nos Defensivos: apaga as linhas repetidas do mesmo produto no
  REC_DEFENSIVOS, mantendo a que tem mais dados e repassando associações e receitas.

### 0.0.8
- Nova tela Movimento CIDASC (envio do movimento de agrotóxicos ao SIGEN, como no receita_e.exe):
  gerar e gravar o movimento do período, enviar ou cancelar itens e excluir os não enviados.

### 0.0.7
- Impressão marca a receita como impressa também quando sai pelo Ctrl+P; se a marcação falhar,
  aparece aviso.
- Erros das rotas registrados no log do servidor.

### 0.0.6
- Localização pelo Google Maps: "Escolher no Google Maps" abre o mapa em satélite; as coordenadas
  copiadas lá (botão direito no ponto → clicar nos números) entram com Ctrl+V ou "Colar
  coordenadas", e a altitude é buscada em seguida.
- Erro do envio à CIDASC pela lista não some mais (a lista recarregava e limpava o aviso).
- Aviso de erro das listas com espaço abaixo; datas do filtro de receitas não encolhem.

### 0.0.5
- "Usar minha localização" já busca a altitude do ponto.
- Confirmação de envio/cancelamento na CIDASC mostra o ambiente (produção ou homologação).
- Recusa do SIGEN por coordenadas fora do município vira aviso claro com as coordenadas e o que
  corrigir.

### 0.0.4
- Envio e cancelamento da receita no SIGEN da CIDASC dentro do app (antes o `receita_e.exe`),
  pelas ações da lista e automaticamente na impressão com `EXIGE_CIDASC_IMPRESSAO=S`.
- Ação Clonar na lista de receitas: abre uma nova receita com os dados e produtos da escolhida;
  o número só sai no Gravar. Coluna Ações com todos os ícones soltos.
- Tela Configurações (REC_CONFIG): ambiente do SIGEN, praga genérica, token do Novo Receituário
  e opções de integração, no padrão do crmWeb.
- Listas com mais de 10 opções viram campo com pesquisa; opções do select no modo escuro.
- Login: rótulo "Token API"; erro do token do Novo Receituário mostra o retorno da API.

### 0.0.3
- Login pelo token do servidor (bmapi.servidores.token) no lugar do número; sem usuário e senha.
  Tela de login no modelo do crmWeb, marca BM-ReceitaAgro.
- Paleta verde-escuro, sálvia, creme e terracota (campo obrigatório).
- Cadastros incluem e editam em abas sobre a lista (como as receitas), com confirmação ao fechar
  com alteração não gravada.
- Painel Geral com indicadores: receitas no dia, semana, mês e ano comparadas com o mesmo trecho
  do período anterior, receitas por dia do mês e os 10 produtos mais receitados no ano.
- Rodapé mostra a identificação do servidor; quadro do servidor saiu do cabeçalho.

### 0.0.2
- Receita aberta em abas sobre a lista, em 3 etapas (dados iniciais, produtos, recomendações e
  observações) com Voltar / Avançar; na inclusão, cabeçalho e produtos são gravados juntos só no
  Gravar da última etapa, que fecha a aba. Fechar com alteração não gravada pede confirmação.
- Observações 1 a 8 coladas, como um texto (Enter e setas passam de linha).
- Erros no AvisoErro e avisos em toast, no padrão do crmWeb.
- Clientes: selo "Somente Leitura" ao lado do título.
- Login mostra o nome da empresa do servidor; listas de profissionais, ARTs e receitas sem filtro
  de empresa, como no Delphi.

### 0.0.1
- Primeira versão: telas acima, numeração anual por profissional, limite de receitas da ART
  (sem contar a própria receita na edição) e localidade do cliente gravada só depois das
  validações (dois erros do Delphi corrigidos).
