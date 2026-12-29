# Changelog

As mudanças de cada versão do Criol para desktop e web.

## [2.2.1] - 2026-12-29

### Adicionado

- Buscas recentes: clicar na barra de busca abre uma caixa com as últimas buscas (artistas,
  álbuns, gêneros, músicas tocadas pela busca e textos confirmados com Enter). Ficam as 20 mais
  recentes de cada fonte, e as que passam 30 dias sem uso somem sozinhas. Dá para tirar uma no X
  ou limpar tudo. No celular (web), elas aparecem no topo da tela Pesquisar.
- Botão Navegar dentro da barra de busca, com ícone próprio, para abrir os gêneros. Clicar na
  barra não leva mais à página de gêneros.
- Editar fontes de pasta (desktop e web): trocar o nome, mudar a pasta principal e ler mais de
  uma pasta na mesma fonte. Trocar a pasta principal (por exemplo, quando a letra da unidade
  muda) mantém o histórico e as playlists.
- Exportar playlists em M3U (menu "…" da playlist) e importar arquivos M3U na aba Playlists da
  Biblioteca. As músicas que não forem encontradas aparecem num aviso.
- README em inglês.
- Windows: grupo Memória em Configurações > Reprodução.
  - "Economizar memória" (desligado por padrão) desliga a aceleração de vídeo e gasta cerca de
    120 MB a menos, em troca de um pouco mais de processador no player em tela cheia. Vale ao
    reabrir o app.
  - "Liberar memória na bandeja" (ligado por padrão): pausado e escondido na bandeja por 5
    minutos, o app fecha a janela e fica só o ícone, com cerca de 110 MB em vez de 400 MB. Ao
    clicar no ícone, volta na mesma música e no mesmo ponto.

### Corrigido

- Aleatório: ligar no meio da fila não sorteia de novo as músicas que já tocaram, e o "repetir
  tudo" sorteia uma ordem nova a cada volta em vez de repetir a mesma.
- Uma pasta de rede fora do ar na hora da leitura não apaga mais a biblioteca e as capas; aparece
  "Pasta indisponível" e tudo fica como estava.
- A animação de "tocando agora" na lista de músicas fazia o app recalcular a tela a cada quadro:
  com música tocando, o processador caiu de um núcleo inteiro para cerca de um terço.
- As capas animadas das mixes no Início param quando a janela fica sem foco ou parada por um
  minuto, e o app gasta menos processador parado.

## [2.2.0] - 2026-12-26

### Adicionado

- Banner no perfil, com foto ou GIF animado (até 4 MB), e GIF animado na foto do perfil (até
  2 MB). Foto e banner agora ficam no IndexedDB, sem o limite do localStorage.
- Imagem nas playlists: clique na capa da playlist ou use o menu "…". Aceita GIF.
- Aviso de versão nova: a saudação da tela inicial alterna com "atualização do app disponível!"
  e o "Sobre", em Configurações, ganha uma bolinha, o que muda na versão e o botão Atualizar.
  No Windows ele baixa e abre o instalador; no macOS abre o .dmg; no Linux e na versão web
  mostra a página da versão ou o comando do Docker. Os avisos podem ser desligados no "Sobre".
- Nova seção Som em Configurações:
  - Volume igual entre as músicas (ReplayGain), por música ou por álbum, com ajuste, volume das
    músicas sem tag e proteção contra distorção. O ganho vem das tags dos arquivos, do Navidrome
    ou do Jellyfin (nos servidores, aparece depois da próxima sincronização).
  - Transição suave entre faixas, de 1 a 12 segundos, com curva suave ou linear e a opção de
    emendar sem transição as faixas seguidas do mesmo álbum.
  - Equalizador de 10 faixas com pré-amplificação e 12 predefinições.

### Mudado

- "Seguir o dia" ficou mais simples: claro das 6h às 18h e escuro à noite, sem meio-termo.
- O perfil saiu do rodapé da barra lateral; fica só a foto no canto de cima.
- Menu do ícone perto do relógio (Windows): o cartão tem sempre o mesmo tamanho e o título
  longo desliza em loop.

## [2.1.7] - 2026-12-10

### Adicionado

- Segundo plano no app desktop: ao fechar a janela, o Criol pergunta se fecha tudo ou continua
  tocando, com a opção de não perguntar de novo. A escolha pode ser mudada em
  Configurações > Reprodução.
- Ícone perto do relógio no app desktop: o botão direito mostra a música atual e permite tocar,
  pausar, avançar, voltar, abrir a janela ou sair.
- Imagem do resumo mensal para redes sociais, em PNG ou JPG: resumo completo, um destaque ou só
  os dados escolhidos, com seis estilos, seis combinações de cores e os formatos Story e Post.
- Rodinha do mouse em cima do volume aumenta e diminui o som.
- O carregamento da biblioteca vira o C do Criol, na tela inicial e no aviso do canto.

### Mudado

- Auto DJ refeito: escolhe músicas parecidas com as últimas que você escolheu, ignora as que você
  pulou, evita repetir artista e, quando faltam parecidas, completa com o que combina com o
  horário.
- Em tela cheia, o player desliza até o centro ao desligar a letra (e de volta ao ligar).
- "Seus tops", no perfil, mostra 5 artistas, 5 músicas e 5 gêneros.

## [2.1.6] - 2026-12-10

### Adicionado

- Pasta do servidor na versão web (Docker): monte a pasta de músicas em `/music` e o próprio
  Criol lê os arquivos, sem precisar de Navidrome ou Jellyfin. Tags, gênero, capas (`cover.jpg`
  ou embutida) e letras (`.lrc`/`.txt` ou embutidas) vêm dos arquivos, com o mesmo código do app
  desktop.
- A pasta é lida quando o container liga e conferida de novo a cada 15 minutos
  (`CRIOL_MUSIC_RESCAN_MINUTES`), só nos arquivos que mudaram; "Escanear de novo" pede uma
  leitura na hora.
- "Pasta do servidor" aparece como primeira opção em "Adicionar fonte" quando há uma pasta
  montada. Favoritos, avaliações, contagens e playlists dela ficam na conta e aparecem em
  qualquer navegador.

### Mudado

- Com contas ligadas, tocar ou listar as músicas da pasta exige estar logado.
- O servidor do Docker vai empacotado num arquivo só (`server.mjs`), sem `node_modules` no
  container.
- Navidrome, Jellyfin e pasta do navegador continuam como fontes.

## [2.1.5] - 2026-11-29

### Adicionado

- Contas na versão web (Docker), como no Jellyfin: cada pessoa entra com nome e senha do Criol e
  tem o próprio perfil, histórico, configurações, fila e servidores de música (com o login). Num
  navegador novo, basta entrar: o Navidrome já vem conectado e a música continua de onde parou.
- Primeiro acesso: cria a conta de administrador, com a opção de trazer os dados que a 2.1.4
  guardou no servidor.
- Tela de entrada com os usuários e as fotos do perfil ("Quem está ouvindo?"), que o
  administrador pode esconder.
- Configurações → Conta: trocar a senha e sair; para o administrador, criar usuários, definir
  senha, dar ou tirar administrador, trazer dados guardados e remover contas (os dados ficam em
  `/data/deleted`).
- Navegador com dados de antes das contas: o Criol pergunta se eles entram na sua conta ou se
  são apagados daquele navegador.

### Mudado

- Senhas guardadas só como hash (scrypt); sessão em cookie que o JavaScript não lê; pedidos de
  outros sites recusados; login bloqueado por 10 minutos depois de 10 senhas erradas.
- `CRIOL_SERVER_*` só deixam o servidor de música preenchido ao adicionar uma fonte;
  `CRIOL_SYNC_SERVERS` saiu; `CRIOL_ACCOUNTS=false` desliga as contas.
- Importar um backup avisa quantas escutas o arquivo tinha quando não há nada novo.

### Corrigido

- Escutas importadas de outro navegador ficavam presas à fonte de lá: não entravam nas mixes nem
  iam para o servidor.

## [2.1.4] - 2026-11-29

### Adicionado

- Versão web (Docker): perfil, histórico de escuta, configurações e fila ficam guardados no
  próprio contêiner, separados por conta do Navidrome/Subsonic ou Jellyfin. Entrar por outro
  navegador, outro aparelho ou outro endereço traz tudo de volta depois do login, inclusive a
  música em que você parou. O Criol confere o login com o servidor de música e nunca guarda a
  senha. Funciona com o servidor de `CRIOL_SERVER_URL` (e outros em `CRIOL_SYNC_SERVERS`);
  adicione o volume `./criol-data:/data` no docker-compose para os dados não sumirem ao recriar
  o contêiner.

### Mudado

- Exportar o perfil agora leva tudo: nome, bio, foto, cor, conquista fixada, resumos mensais e
  histórico, no mesmo formato do Criol Android.
- Importar junta com o que já existe em vez de só acrescentar escutas: a mesma escuta não se
  repete (mesmo id ou mesma música com até 90 s de diferença) e é completada com o que faltava;
  o perfil só ganha o que estiver vazio; resumos mensais são acrescentados ou recalculados sem
  perder informação. No fim aparece o que mudou.
- A imagem Docker usa um servidor Node pequeno no lugar do nginx (mesma porta 9180, mesmas
  variáveis).

### Corrigido

- O histórico exportado pelo desktop/web agora é lido pelo Criol Android, e vice-versa.

## [2.1.3] - 2026-11-27

### Mudado

- Daylist e mixes da Manhã/Tarde/Noite seguem o humor de cada horário: o Criol aprende o que
  você ouve (e o que você pula) em cada hora do dia, numa janela de cerca de 4 horas, com as
  escutas recentes valendo mais. Quem ouve jazz cedo e trap a partir das 9h recebe jazz às 6h e
  trap às 10h; quem pula metal de manhã não recebe metal de manhã.
- Com pouco histórico num horário, a escolha usa a energia esperada para a hora (calmo cedo,
  mais pesado à tarde e à noite) junto com o seu gosto geral: sem histórico, nada de heavy metal
  às 7h, a não ser que você ouça metal de manhã.
- A daylist se renova a cada 4 horas (0h, 4h, 8h, 12h, 16h e 20h).

### Adicionado

- A página da daylist e das mixes do período mostra quanto a playlist combina com o horário
  (ex.: "Combina 87% com o horário").

## [2.1.2] - 2026-11-26

### Adicionado

- Tema que segue o dia (Configurações → Aparência → Seguir o dia): a interface fica clara de
  manhã, vai escurecendo durante a tarde e fica escura à noite, clareando de novo ao amanhecer.
  O tema escolhido é uma das pontas (um tema escuro vira o da noite; um claro, o do dia). A conta
  é a mesma do Criol Android, então as duas versões mudam juntas.

### Corrigido

- Menus e submenus saíam da janela: agora viram para o outro lado ou sobem quando não cabem
  (ex.: "Adicionar à playlist" perto da borda direita, "Velocidade" e "Timer de sono" perto de
  baixo). Listas longas rolam dentro do menu.
- A aba do navegador continuava com o ícone antigo: o ícone agora é carregado com a versão no
  endereço e o servidor do Docker pede para o navegador sempre conferir.

## [2.1.1] - 2026-11-25

### Mudado

- Ícone novo, igual ao do Criol Android (app, instaladores, aba do navegador e versão web
  instalada).
- Gêneros quase sempre têm imagem: o card usa a capa de um dos artistas que mais aparecem no
  gênero e, se ela não carregar, tenta a de outro.

### Corrigido

- Menu da música no player em tela cheia: as estrelas e o "Favoritar" mudam na hora, sem fechar o
  menu; "Ir para o álbum/artista" sai da tela cheia; "Tocar" não aparece para a música que já
  está tocando.
- Vírgula solta entre os gêneros no rodapé da página do álbum.

## [2.1.0] - 2026-11-25

### Adicionado

- Endereço alternativo do servidor (Navidrome/Subsonic e Jellyfin): quando o principal não
  responde, o Criol passa sozinho para o alternativo e volta ao principal quando ele responde de
  novo. Dá para editar os dois em Configurações → Fontes. No Docker:
  `CRIOL_SERVER_FALLBACK_URL`.
- Botão do Auto DJ na barra do player e no player em tela cheia.

### Mudado

- Capas do "Feito para você" iguais às do Criol Android (orbe da daylist, ícones por período,
  mosaico nas mixes de gênero).

### Corrigido

- Capa da música às vezes não aparecia na barra do player.
- Botões ligados (letra, fila) não se destacavam no player em tela cheia.
- Pasta local: álbum dividido em dois quando só algumas faixas tinham "artista do álbum".
- Pasta local: gêneros como ", Rap/Hip Hop" quando a tag trazia o separador grudado.
- Mixes antigas continuavam com gêneros ou músicas que saíram da biblioteca.
- Rádio: o mesmo artista podia tocar duas vezes seguidas no fim da fila.

## [2.0.0] - 2026-11-25

Primeira versão do Criol para desktop e web, com a mesma biblioteca, o mesmo perfil e as mesmas
mixes do app Android. Substitui o Crify.

### Adicionado

- Fontes: pastas do computador (desktop e navegador), Navidrome/Subsonic e Jellyfin, com troca
  rápida pela barra lateral. A biblioteca fica em cache no aparelho e abre na hora.
- Pasta local lê tags e capas dos arquivos; sem tags, usa o caminho "Artista/Álbum/01 - Título".
- Biblioteca com músicas, álbuns, artistas, gêneros, pastas, playlists e favoritos, ordenação
  e listas virtualizadas para bibliotecas grandes.
- Busca sem acentos com melhor resultado.
- Player com fila reordenável, aleatório, repetir, velocidade, timer de sono, teclas de mídia,
  controles do sistema e retomada da fila por fonte.
- Letras sincronizadas do arquivo, da tag, do servidor, de pastas de letras e do LRCLIB.
- Feito para você: daylist, mixes por período do dia, No Repeat, De volta pro repeat, Radar de
  descobertas e mixes por gênero.
- Rádio da música e Auto DJ.
- Perfil com estatísticas, DNA musical, relógio musical, tops, conquistas e resumo mensal.
- 16 temas, cor de destaque e cabeçalhos na cor da capa.
- Layout de celular com navegação inferior, mini player e player em tela cheia com gestos.
- Português e inglês.

### Vindo do Crify

- Na primeira vez que abre, traz sozinho os servidores, pastas, fila, histórico, perfil,
  playlists e configurações do Crify.
- A imagem Docker agora é `ghcr.io/tiqui/criol`; as variáveis `CRIFY_SERVER_*` continuam valendo.
