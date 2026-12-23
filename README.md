# Mergulho Solar

![A Ícaro-1 diante do Sol visto em 171 Å](public/capa.jpg)

Jogo 3D no navegador, feito em three.js. Você pilota a Ícaro-1 pela coroa do
Sol, desvia de laços, rotores, cortinas de plasma e erupções, e tenta chegar
mais perto da estrela do que a Parker Solar Probe, que passou a 9,86 raios
solares do centro do Sol em dezembro de 2024.

**Jogar: https://rodrigoserpagemini-coder.github.io/claude/**

## O que tem

- **Oito missões**, do vento solar à superfície, com três estrelas cada. A
  primeira ensina a jogar, e perder a mesma missão várias vezes seguidas traz
  reforços da base, para ninguém ficar parado.
- **Mergulho livre** a partir de qualquer região já alcançada, e um **desafio
  diário** com o mesmo percurso e a mesma nave para todo mundo.
- **Hangar**: os dados enviados à Terra compram nove melhorias, e as conquistas
  liberam pinturas.
- **Cinco regiões**, cada uma na cor do filtro com que os observatórios solares
  a enxergam: luz visível, 211 Å, 171 Å, 131 Å e 304 Å.
- **Acontecimentos**: ejeções de massa coronal, erupções de classe X, cometas
  para seguir e janelas de transmissão com a Terra.
- **Duas câmeras**: externa e cabine em primeira pessoa, com radar, mostradores
  e telas que funcionam de verdade.
- **Modo foto** na pausa: a cena congela, a câmera gira livre e a imagem sai em
  PNG.
- **Trilha gerada na hora**, que muda de tom, ritmo e densidade conforme a
  região e o perigo. Nenhum arquivo de áudio.
- 20 conquistas, histórico dos mergulhos e progresso salvo no navegador.

## Controles

| | Teclado e mouse | Controle | Toque |
|---|---|---|---|
| Pilotar | mouse ou `W` `A` `S` `D` | analógico esquerdo | arrastar o dedo |
| Acelerar | `Espaço` ou botão esquerdo | gatilho direito ou `A` | botão da seta |
| Escudo magnético | `E` ou botão direito | `B` ou `LB` | botão do hexágono |
| Pulso magnético | `Q` | `X` ou `RB` | botão das ondas |
| Trocar de câmera | `C` | `Y` | botão da câmera |
| Pausar | `Esc` ou `P` | `Start` | botão de pausa |
| Tela cheia | `F` | | em Ajustes |

## Rodar

```bash
npm install
npm run dev            # servidor de desenvolvimento
npm run build          # versão de produção em dist/
npm run build:single   # tudo em um único HTML, em dist-single/
npm run balance        # mede a dificuldade das missões com pilotos simulados
```

## Como funciona

**O corredor é reto.** Na simulação a nave fica em `z = 0` e o percurso anda até
ela. Uma curvatura compartilhada (`core/bend.js`) desloca tudo o que está à
frente por `c · z²`, nos shaders e no JS. Na tela o caminho serpenteia, mas as
colisões continuam simples: cada obstáculo é testado uma vez, no plano da nave,
com a sua própria função de distância em 2D.

**As regras não conhecem o desenho.** `Dive`, `Field`, `Director` e `Events`
rodam em Node, sem tela. É assim que `npm run balance` voa cada missão centenas
de vezes com pilotos de quatro níveis de habilidade e diz quantos vencem de
primeira e em quantas tentativas nove em cada dez passam. O `Director` monta as
ondas de obstáculos em torno de uma linha livre, então sempre existe uma saída.

**Nada na imagem é sorteado por pixel.** Ruídos são assados em texturas ao abrir
o jogo, e por isso a cena não tem granulado. O canal alfa do quadro marca o que é
geometria sólida; o antisserrilhado age só ali, e estrelas e linhas finas, que já
nascem suaves, ficam intactas.

**A cabine é desenhada por último**, em uma cena própria e na resolução cheia da
tela. Os instrumentos ficam nítidos mesmo quando o mundo é desenhado menor para
manter a fluidez, e nada é desenhado sobre o vidro.

**A qualidade se ajusta sozinha** em sete degraus. Se baixar dois degraus não
render nada (tela de 30 Hz, economia de bateria), ela volta e fica como estava.

```
src/
  config.js            escala, ritmo, calor, energia e as cinco regiões
  core/                curvatura, controles, qualidade automática, matemática
  render/
    Pipeline.js        HDR, brilho, reflexos, ondas de choque, antisserrilhado
    batches.js         plasma: tubos, cordões, bolhas, halos e frentes, em lotes
    bake.js            texturas de ruído e do Sol, geradas ao abrir
    lit.js             limites de brilho das superfícies iluminadas
  world/
    Sky.js             Sol, coroa e Via Láctea
    FieldLines.js      linhas de campo magnético
    Scenery.js         laços da coroa, espículas, partículas e estrelas
    Atmosphere.js      transição de cor e luz entre regiões
  game/
    Dive.js            um mergulho: calor, energia, pontos, vitória e derrota
    Field.js           obstáculos e itens, com colisão e desenho
    Director.js        compõe o percurso
    Events.js          ejeções, erupções, cometas e transmissões
    campaign.js        missões, melhorias, conquistas, pinturas, desafio diário
    Cockpit.js         a cabine
    Ship.js            a nave
    Rig.js             câmeras
    Game.js            liga tudo: estados, eventos, efeitos
  audio/               síntese, trilha e efeitos em Web Audio
  ui/                  HUD, radar e menus
scripts/
  balance.mjs          pilotos simulados
  build-single.mjs     versão em um único arquivo
```

## Publicar

`.github/workflows/deploy.yml` publica `dist/` no GitHub Pages a cada push na
`main` ou no branch de trabalho. Commits com `[skip ci]` na mensagem não
publicam.
