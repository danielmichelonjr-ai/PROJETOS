// Leilão de frete: lê as tabelas vigentes guardadas no KiwiSystem e cota um mesmo pedido em todas elas.
import { baixarArquivoTabela } from './dados'
import { lerArquivo } from './planilha'
import { aliquotaIcms, lerTabelaIntelipost, simularFrete, type FreteSimulado, type TabelaIntelipost } from './tabelaIntelipost'
import type { MetodoTransportadora, TabelaFrete } from './transportadoras'
import { filialDoMetodo, type Filial } from './prazosManuseio'

export interface TabelaLida {
  metodo: MetodoTransportadora
  tabela: TabelaFrete
  lida: TabelaIntelipost | null
  erro: string | null
}

/** Lê o conteúdo de cada tabela vigente que tem arquivo guardado. Fica em memória enquanto a página estiver aberta. */
let cache: { chave: string; lidas: TabelaLida[] } | null = null

export async function lerTabelasVigentes(
  metodos: MetodoTransportadora[],
  tabelas: TabelaFrete[],
  progresso: (feitas: number, total: number) => void,
): Promise<TabelaLida[]> {
  const porId = new Map(metodos.map((m) => [m.metodo_id, m]))
  const alvo = tabelas.filter((t) => t.vigente && t.storage_path && porId.has(t.metodo_id))
  const chave = alvo.map((t) => `${t.contrato_id}:${t.enviado_em}`).sort().join('|')
  if (cache?.chave === chave) return cache.lidas
  const lidas: TabelaLida[] = []
  let feitas = 0
  progresso(0, alvo.length)
  // Poucas de cada vez: cada arquivo é baixado e aberto no navegador.
  const fila = [...alvo]
  async function trabalhar() {
    for (let t = fila.shift(); t; t = fila.shift()) {
      const metodo = porId.get(t.metodo_id)!
      try {
        const abas = await lerArquivo(await baixarArquivoTabela(t.storage_path!))
        let lida: TabelaIntelipost | null = null
        let erro = ''
        for (const a of abas) {
          try {
            lida = lerTabelaIntelipost(a.linhas, t.arquivo)
            break
          } catch (e) {
            erro = (e as Error).message
          }
        }
        lidas.push({ metodo, tabela: t, lida, erro: lida ? null : erro || 'Arquivo sem abas.' })
      } catch (e) {
        lidas.push({ metodo, tabela: t, lida: null, erro: (e as Error).message })
      }
      progresso(++feitas, alvo.length)
    }
  }
  await Promise.all([trabalhar(), trabalhar(), trabalhar()])
  cache = { chave, lidas }
  return lidas
}

/** UF de onde sai cada filial (Matriz no RS, confirmado pelo Daniel em 21/12/2026), para a alíquota de ICMS quando a tabela não traz o ICMS incluso. */
export const UF_FILIAL: Record<Filial, string> = { Matriz: 'RS', 'Filial SP': 'SP', 'Filial RJ': 'RJ', 'Filial MG': 'MG', 'Filial PE': 'PE' }

export interface Lance {
  metodo: MetodoTransportadora
  filial: Filial
  tabela: TabelaFrete
  frete: FreteSimulado
  icmsPct: number
}

export interface ResultadoLeilao {
  lances: Lance[]
  naoAtendem: TabelaLida[]
  semLeitura: TabelaLida[]
}

export function leiloar(lidas: TabelaLida[], cep: number, uf: string, peso: number, valorNf: number): ResultadoLeilao {
  const lances: Lance[] = []
  const naoAtendem: TabelaLida[] = []
  const semLeitura: TabelaLida[] = []
  for (const l of lidas) {
    if (!l.lida) {
      semLeitura.push(l)
      continue
    }
    const filial = filialDoMetodo(l.metodo.metodo_id)
    const icmsPct = aliquotaIcms(UF_FILIAL[filial], uf)
    const frete = simularFrete(l.lida, cep, peso, valorNf, icmsPct, true)
    if (frete) lances.push({ metodo: l.metodo, filial, tabela: l.tabela, frete, icmsPct })
    else naoAtendem.push(l)
  }
  lances.sort((a, b) => a.frete.total - b.frete.total || a.frete.prazo - b.frete.prazo)
  return { lances, naoAtendem, semLeitura }
}
