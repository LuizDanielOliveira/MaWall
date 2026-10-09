# 04 · Prancha de escolha — regras comuns aos três construtores

Objetivo: um STYLE FRAME por conceito (A Giro, B Mutirão, C Ponto de vista), renderizado de
verdade no Blender 5.2, para o dono escolher olhando imagens. Qualidade de peça final, não de
rascunho: é por esta imagem que ele vai decidir. Ele reprovou trabalhos anteriores por falta de
detalhe — material, luz e micro-detalhe são o critério.

## Leitura obrigatória antes de começar
- `BRIEF.md`, `01-direcao-de-arte.md` (o seu conceito + §0 mapa do quadro + §3.3 paleta,
  §3.4 grading, §3.9 nunca fazer), `02-plano-tecnico.md` (§1.2, §2, §6, §6.5 armadilhas do 5.2,
  §7.2 tamanho mínimo de detalhe), `03-referencias.md` (§2 premium × template).
- `scripts/markgeo.py` — geometria exata dos paths da marca (use-o; não redesenhe a marca;
  não corrija as assimetrias 12/13).

## Blender
- `"C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" --background --factory-startup --python <script> -- <args>`
- Nunca abra a interface, nunca feche janelas do Blender do usuário, nunca altere preferências salvas.
- Cycles + OPTIX (configure a GPU dentro do script, como em `restaurant-os/scripts/design/render-login-motion.py`), AgX, denoise OIDN.
- Tudo procedural, nenhum asset/HDRI baixado.

## Trava da GPU (obrigatória — três agentes dividem uma RTX 3070 Ti 8 GB)
Antes de CADA render na GPU, adquira a trava; solte logo depois (use try/finally):
```python
import os, time
LOCK = r"C:\Users\Luiz\Documents\GitHub\MaWall\art\login-motion-mark\.gpu.lock"
def acquire():
    while True:
        try:
            fd = os.open(LOCK, os.O_CREAT | os.O_EXCL | os.O_WRONLY); os.write(fd, str(os.getpid()).encode()); os.close(fd); return
        except FileExistsError:
            try:
                if time.time() - os.path.getmtime(LOCK) > 900: os.remove(LOCK)  # trava órfã > 15 min
            except OSError: pass
            time.sleep(3)
def release():
    try: os.remove(LOCK)
    except OSError: pass
```
Cada render de iteração deve levar ≤ 3 min. Preferir iterar em 768² e 64–128 samples, e só o
final em 1440² com 256 samples.

## Saídas (por conceito X = A | B | C)
- `scripts/prancha_X.py` — script único e determinístico que constrói a cena do zero e renderiza
  (args: `--out`, `--res`, `--samples`, `--frame`). Salva também `prancha/X.blend` (ignorado no git).
- `prancha/X-<nome>.png` — o frame final, 1440×1440.
- `prancha/X-<nome>-login.png` — o mesmo frame recortado e composto como apareceria no painel do
  login em 1920×1080 (painel ≈1268×1080, `object-fit: cover`, `object-position: center 55%`),
  com o véu do CSS por cima (ver `restaurant-os/apps/web/src/login.css`, regra
  `.login-visual[data-auth-visual="cinematic-test"] .login-motion-scene::after`) e marcações
  simples das zonas do HTML (marca no sup-esq, texto no inf-esq, botão no sup-dir). Pode compor
  com numpy/PIL do Python do Blender ou com o compositor — o que for mais confiável.
- `prancha/X-notas.md` — 10–20 linhas: o que o frame mostra, qual momento do roteiro, tempo de
  render medido, o que ainda falta para a peça final.

## Método de qualidade (obrigatório)
1. Construa, renderize pequeno, OLHE a imagem (Read do PNG), critique como diretor de arte
   exigente: parece plástico? a marca lê? cores batem com a paleta (meça pixels)? cantos
   esquerdos calmos? detalhes visíveis na entrega (≥ ~1 mm, ver 02 §7.2)?
2. Corrija e repita. No mínimo 3 iterações reais antes do final.
3. Só então o render final de 1440².

## Proibido
- Mexer fora de `art/login-motion-mark/` (não toque em `restaurant-os/`, nem nos arquivos dos
  outros conceitos).
- `git add`/commit/push.
- Comida, cozinha, utensílios, texto dentro da imagem, azul/ciano, lens flare, bloom.
