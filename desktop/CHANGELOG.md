# Changelog

As mudanças de cada versão do Criol para desktop e web.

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
