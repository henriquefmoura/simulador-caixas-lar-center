# Simulador 2D de caixas — Lar Center

O painel reproduz os atendimentos de julho de 2026 e permite testar a mesma demanda com outra quantidade de caixas.

## Acesso online

O painel publicado pode ser aberto em qualquer computador em:

https://henriquefmoura.github.io/simulador-caixas-lar-center/

## Executar

No PowerShell, dentro desta pasta:

```powershell
python extrair_dados.py
python -m http.server 8000
```

Abra `http://localhost:8000` no navegador.

## Premissas

- Um cliente corresponde a uma linha marcada como `Novo Cupom = 1`.
- Self-checkout (`LDAP 9000`) é excluído.
- A planilha não contém a entrada real na fila. Por isso, a chegada é aproximada pela hora de início do cupom.
- No modo observado, preservam-se operador e duração registrados.
- No cenário, os mesmos clientes são distribuídos por fila única e ordem de chegada (FCFS).
- Para legibilidade e proteção contra outliers, a animação limita atendimentos individuais a 30 minutos.

## Divergências de preço

- A lista externa está em `relatorio_divergencias_preco.xlsx`.
- O cruzamento usa correspondência exata entre a descrição após o SKU no relatório e a descrição do produto na venda, normalizando apenas acentos, caixa e pontuação.
- Não são aceitos pareamentos aproximados para evitar associar produtos diferentes.
- A frequência do relatório é correlacionada com o tempo médio e com o excesso ajustado de cada item.
- O excesso ajustado compara o cupom com cupons sem itens da lista que tenham a mesma quantidade de linhas de produtos (`20+` agrupado).
- O relatório não identifica o cupom específico no qual houve divergência. A análise mede associação entre a presença do item e a demora, não a ocorrência confirmada do erro naquele cupom.

## Priorização de produtividade

- Famílias, produtos e atendentes são comparados com a mediana de cupons que possuem a mesma quantidade de linhas de itens (`20+` agrupado).
- “Horas de oportunidade” representam o excesso líquido acima dessa referência; oportunidades de produtos e famílias podem se sobrepor e não devem ser somadas.
- O cenário para cestas com 8 ou mais itens usa uma redução conservadora de 15% do tempo observado.
- Variação por atendente é um sinal para observar processo, equipamento, horário e mix de produtos, não uma avaliação conclusiva da pessoa.
- Nos cenários Top 5 e Top 10, cupons que contêm as famílias prioritárias têm sua duração reduzida até a mediana de uma cesta com a mesma quantidade de itens, nunca abaixo dela.
- A quantidade sugerida do Excel é recalculada proporcionalmente à redução da carga total de atendimento em cada hora, preservando o método original como referência.
