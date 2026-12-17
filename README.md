# MarcaVetorial — Brand Logo Studio

Ferramenta independente para pesquisar logos de marcas e exportar versões monocromáticas em SVG.

## Recursos
- Busca local no catálogo Simple Icons (mais de 3.400 símbolos de marcas, conforme a versão do pacote).
- Busca complementar no Wikimedia Commons por arquivos SVG.
- Campo opcional para restringir a busca usando o domínio/site oficial.
- Nova busca com variação dos termos de pesquisa.
- Pré-visualização e seleção manual do resultado correto.
- Bloqueio de SVGs que incorporam imagens raster (`<image>`).
- Exportação em SVG preto (#000000), SVG branco (#FFFFFF) e ZIP com as duas versões.
- Histórico de pesquisas durante a sessão.

## Rodar localmente
Requer Node.js 18 ou superior.

```bash
npm install
npm run dev
```

## Publicar no Vercel
1. Extraia o ZIP e crie um repositório GitHub independente para esta pasta.
2. Importe o repositório no Vercel.
3. Framework: Vite. Build command: `npm run build`. Output directory: `dist`.

Não há integração com o Personalizador de PDFs.

## Fontes e limitações
- Simple Icons: catálogo de símbolos de marcas em SVG. A cobertura é maior para marcas digitais/tecnológicas e símbolos, e nem sempre inclui o logotipo institucional completo.
- Wikimedia Commons: resultados adicionais de SVG enviados pela comunidade. A licença e a procedência variam por arquivo; confira a página de origem antes de uso.
- O sistema não usa Google Images nem promete encontrar todas as marcas. Ausência de resultado significa que as fontes consultadas não retornaram um SVG elegível.
- A verificação atual valida a estrutura SVG e bloqueia a tag `<image>`, mas não substitui uma auditoria visual de cada caminho, fonte, máscara, filtro ou referência externa. Confira o logo selecionado antes de produção.
- A ferramenta transforma as cores dos atributos `fill` e `stroke` mais comuns; logos com gradientes, máscaras, CSS complexo ou múltiplas cores podem exigir revisão manual.
- Marcas e logotipos são propriedade de seus respectivos titulares. Verifique permissões e diretrizes de uso.
