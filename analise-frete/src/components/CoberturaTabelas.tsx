import { useMemo, useState } from 'react'
import { baseCidades } from '../lib/cidades'
import { coberturaPorOrigem, situacao, type CoberturaOrigem, type Situacao } from '../lib/cobertura'
import { num } from '../lib/formato'
import { lerTabelasVigentes } from '../lib/leilao'
import { baixarXlsx } from '../lib/planilha'
import type { MetodoTransportadora, TabelaFrete } from '../lib/transportadoras'

// Varredura das faixas de CEP de todas as tabelas vigentes contra os 5.570 municípios do Brasil:
// quanto está coberto, no geral e por origem, e quais municípios ficam de fora.

const pctTxt = (x: number) => `${(x * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
const cepTxt = (n: number) => String(n).padStart(8, '0').replace(/^(\d{5})/, '$1-')
const faixasTxt = (f: [number, number][]) => f.map(([a, b]) => (a === b ? cepTxt(a) : `${cepTxt(a)} a ${cepTxt(b)}`)).join(' · ') || '—'
const ROTULO: Record<Situacao, string> = { coberta: 'Coberta', parcial: 'Parcial', descoberta: 'Descoberta' }

export default function CoberturaTabelas({ metodos, tabelas }: { metodos: MetodoTransportadora[]; tabelas: TabelaFrete[] }) {
  const [res, setRes] = useState<CoberturaOrigem[] | null>(null)
  const [lendo, setLendo] = useState('')
  const [erro, setErro] = useState('')
  const [sel, setSel] = useState(0)
  const [uf, setUf] = useState('')
  const [mostrar, setMostrar] = useState<'fora' | 'um'>('fora')

  async function analisar() {
    setErro('')
    try {
      const ativos = metodos.filter((m) => m.ativo)
      const lidas = await lerTabelasVigentes(metodos, tabelas, (f, t) => setLendo(`Lendo as tabelas de frete: ${f} de ${t}…`))
      setLendo('Cruzando as faixas de CEP com os municípios…')
      const base = await baseCidades()
      await new Promise((r) => setTimeout(r, 30))
      const ids = new Set(ativos.map((m) => m.metodo_id))
      setRes(coberturaPorOrigem(lidas.filter((l) => ids.has(l.metodo.metodo_id)), base.linhas))
      setSel(0)
      setUf('')
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setLendo('')
    }
  }

  const o = res?.[sel]
  const lista = useMemo(() => {
    if (!o) return []
    const base = o.cidades.filter((c) => (!uf || c.uf === uf) && (mostrar === 'fora' ? situacao(c) !== 'coberta' : situacao(c) !== 'descoberta' && c.metodos.length === 1))
    return base.sort((a, b) => a.pct - b.pct || a.uf.localeCompare(b.uf) || a.cidade.localeCompare(b.cidade))
  }, [o, uf, mostrar])

  async function exportar() {
    if (!res) return
    const linhas = (x: CoberturaOrigem) =>
      x.cidades
        .filter((c) => situacao(c) !== 'coberta')
        .sort((a, b) => a.uf.localeCompare(b.uf) || a.cidade.localeCompare(b.cidade))
        .map((c) => [x.origem, c.uf, c.cidade, ROTULO[situacao(c)], Math.round(c.pct * 1000) / 10, faixasTxt(c.faixas), faixasTxt(c.naTabela), faixasTxt(c.faltando), c.metodos.join(', ')])
    await baixarXlsx(`Cobertura das tabelas de frete ${new Date().toLocaleDateString('pt-BR').replace(/\//g, '-')}.xlsx`, [
      {
        nome: 'Resumo por origem',
        cabecalho: ['Origem', 'Métodos ativos com tabela', 'Estados atendidos', 'Municípios nesses estados', 'Cobertos', 'Parciais', 'Descobertos', '% cobertos'],
        linhas: res.map((x) => [x.origem, x.metodos.length, x.ufs.join(', '), x.total, x.cobertas, x.parciais, x.descobertas, Math.round((x.cobertas / (x.total || 1)) * 1000) / 10]),
      },
      {
        nome: 'Por estado',
        cabecalho: ['Origem', 'UF', 'Municípios', 'Cobertos', 'Parciais', 'Descobertos', '% cobertos'],
        linhas: res.flatMap((x) => x.porUf.map((r) => [x.origem, r.uf, r.total, r.cobertas, r.parciais, r.descobertas, Math.round((r.cobertas / (r.total || 1)) * 1000) / 10])),
      },
      {
        nome: 'Municípios fora',
        cabecalho: ['Origem', 'UF', 'Município', 'Situação', '% da faixa de CEP coberta', 'Faixa completa do município', 'CEPs que estão nas tabelas', 'CEPs faltando nas tabelas', 'Métodos que atendem parte'],
        linhas: res.flatMap(linhas),
      },
    ])
  }

  return (
    <div className="card" style={{ marginTop: 18 }}>
      <h3 style={{ marginTop: 0 }}>Cobertura das tabelas de frete</h3>
      <p className="suave" style={{ marginTop: 0 }}>
        Cruza as faixas de CEP de todas as tabelas vigentes dos métodos <b>ativos</b> com os 5.570 municípios do Brasil (base de CEPs por cidade do sistema). Um município
        é <b>coberto</b> quando toda a faixa de CEP dele cai em alguma tabela, <b>parcial</b> quando só parte cai e <b>descoberto</b> quando nenhuma tabela atende. Por
        origem, a conta considera só os estados que aparecem nas tabelas daquela origem.
      </p>
      <div className="linha">
        <button className="btn primario" onClick={analisar} disabled={!!lendo}>
          {res ? 'Analisar de novo' : 'Analisar cobertura'}
        </button>
        {res && (
          <button className="btn" onClick={exportar}>
            Baixar Excel
          </button>
        )}
      </div>
      {lendo && <p className="suave">{lendo}</p>}
      {erro && <p className="erro">{erro}</p>}

      {res && (
        <>
          <div className="tabela-wrap" style={{ marginTop: 14 }}>
            <table>
              <thead>
                <tr>
                  <th>Origem</th>
                  <th className="num">Métodos</th>
                  <th>Estados atendidos</th>
                  <th className="num">Municípios</th>
                  <th className="num">Cobertos</th>
                  <th className="num">Parciais</th>
                  <th className="num">Descobertos</th>
                  <th className="num">% cobertos</th>
                </tr>
              </thead>
              <tbody>
                {res.map((x, i) => (
                  <tr key={x.origem} className={i === sel ? 'linha-aberta' : undefined} style={{ cursor: 'pointer' }} onClick={() => (setSel(i), setUf(''))}>
                    <td style={{ fontWeight: i === 0 ? 700 : 400 }}>{x.origem}</td>
                    <td className="num" title={x.metodos.join(', ')}>
                      {x.metodos.length}
                    </td>
                    <td className="suave" style={{ whiteSpace: 'normal', maxWidth: 260 }}>
                      {i === 0 ? 'Brasil inteiro' : x.ufs.join(', ')}
                    </td>
                    <td className="num">{num(x.total)}</td>
                    <td className="num">{num(x.cobertas)}</td>
                    <td className="num">{num(x.parciais)}</td>
                    <td className="num">{num(x.descobertas)}</td>
                    <td className="num" style={{ fontWeight: 700 }}>
                      {pctTxt(x.cobertas / (x.total || 1))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="suave" style={{ margin: '6px 0 0' }}>
            Clique numa origem para ver os estados e os municípios que faltam.
          </p>

          {o && (
            <>
              <h4 style={{ marginBottom: 6 }}>{o.origem} · por estado</h4>
              <div className="linha" style={{ flexWrap: 'wrap', gap: 6 }}>
                <button className={`btn ${uf === '' ? 'primario' : ''}`} onClick={() => setUf('')}>
                  Todos
                </button>
                {o.porUf.map((r) => (
                  <button key={r.uf} className={`btn ${uf === r.uf ? 'primario' : ''}`} onClick={() => setUf(r.uf)} title={`${num(r.cobertas)} de ${num(r.total)} cobertos`}>
                    {r.uf} <span className="suave">{pctTxt(r.cobertas / (r.total || 1))}</span>
                  </button>
                ))}
              </div>

              <div className="alternar" role="group" style={{ marginTop: 12 }}>
                <button className={mostrar === 'fora' ? 'ativo' : ''} onClick={() => setMostrar('fora')}>
                  Descobertos e parciais
                </button>
                <button className={mostrar === 'um' ? 'ativo' : ''} onClick={() => setMostrar('um')}>
                  Atendidos por um método só
                </button>
              </div>
              <p className="suave" style={{ margin: '8px 0' }}>
                {num(lista.length)} município(s){uf ? ` em ${uf}` : ''}.
                {mostrar === 'um' && ' Sem alternativa se essa transportadora falhar ou recusar.'}
              </p>
              {lista.length > 0 && (
                <div className="tabela-wrap" style={{ maxHeight: 520 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>UF</th>
                        <th>Município</th>
                        <th>Situação</th>
                        <th className="num">% da faixa coberta</th>
                        <th>Faixa completa do município</th>
                        <th>Está nas tabelas</th>
                        <th>Falta nas tabelas</th>
                        <th>Métodos que atendem</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lista.slice(0, 1500).map((c) => {
                        const s = situacao(c)
                        return (
                          <tr key={`${c.uf}|${c.cidade}`}>
                            <td>{c.uf}</td>
                            <td>{c.cidade}</td>
                            <td>
                              <span className={`chip ${s === 'coberta' ? 'ok' : s === 'parcial' ? 'alerta' : ''}`}>{ROTULO[s]}</span>
                            </td>
                            <td className="num">{pctTxt(c.pct)}</td>
                            <td className="suave" style={{ whiteSpace: 'normal' }}>
                              {faixasTxt(c.faixas)}
                            </td>
                            <td style={{ whiteSpace: 'normal' }}>{faixasTxt(c.naTabela)}</td>
                            <td style={{ whiteSpace: 'normal', color: c.faltando.length ? 'var(--vermelho)' : undefined }}>{faixasTxt(c.faltando)}</td>
                            <td className="suave" style={{ whiteSpace: 'normal' }}>
                              {c.metodos.join(', ') || '—'}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {lista.length > 1500 && <p className="suave">Mostrando 1.500; a lista completa está no Excel.</p>}
            </>
          )}
        </>
      )}
    </div>
  )
}
