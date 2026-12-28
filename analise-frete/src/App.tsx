import { Suspense, lazy, useEffect, useState } from 'react'
import AbaCompetitividade from './components/AbaCompetitividade'
import AbaImportacao from './components/AbaImportacao'
import AbaJadlog from './components/AbaJadlog'
import AbaPrazosManuseio from './components/AbaPrazosManuseio'
import AbaTransportadoras from './components/AbaTransportadoras'
import Login from './components/Login'
import { aoMudarSessao, definirSenha, modoDemo, sair, usuarioAtual, type Usuario } from './lib/dados'

// Carregada só quando aberta: traz o d3 (gráficos), que pesa no primeiro acesso.
const AbaCotacao = lazy(() => import('./components/AbaCotacao'))
const AbaAuditoria = lazy(() => import('./components/AbaAuditoria'))
const AbaAuditoriaHistorico = lazy(() => import('./components/AbaAuditoriaHistorico'))

type Aba = 'competitividade' | 'importacao' | 'jadlog' | 'cotacao' | 'prazos' | 'transportadoras' | 'auditoria' | 'auditoria_historico'

const MENU: { id: Aba; rotulo: string; sub?: boolean }[] = [
  { id: 'competitividade', rotulo: 'Competitividade de frete' },
  { id: 'importacao', rotulo: 'Importar propostas · Intelipost' },
  { id: 'jadlog', rotulo: "Validação SKU's Jadlog" },
  { id: 'cotacao', rotulo: 'Cotação x Faturamento' },
  { id: 'prazos', rotulo: 'Prazos de Manuseio' },
  { id: 'transportadoras', rotulo: 'Transportadoras' },
  { id: 'auditoria', rotulo: 'Auditoria de Frete' },
  { id: 'auditoria_historico', rotulo: 'Histórico', sub: true },
]

export default function App() {
  const [usuario, setUsuario] = useState<Usuario | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [aba, setAba] = useState<Aba>('competitividade')
  const [recuperando, setRecuperando] = useState(false)

  useEffect(() => {
    usuarioAtual()
      .then((u) => setUsuario(u))
      .catch(() => setUsuario(null))
      .finally(() => setCarregando(false))
    return aoMudarSessao((u, recuperandoSenha) => {
      setUsuario(u)
      if (recuperandoSenha) setRecuperando(true)
    })
  }, [])

  if (carregando) return <Carregando />
  if (!usuario) return <Login aoEntrar={setUsuario} />
  if (recuperando) return <NovaSenha aoConcluir={() => setRecuperando(false)} />

  return (
    <>
      {modoDemo && (
        <div className="faixa-demo">
          Modo demonstração: Supabase não configurado, os dados ficam salvos só neste navegador.
        </div>
      )}
      <header className="topo">
        <img src="/logo-multimoveis.png" alt="Multimóveis 30 anos" />
        <div className="usuario">
          {usuario.email}
          <button
            className="btn pequeno"
            onClick={async () => {
              await sair()
              setUsuario(null)
            }}
          >
            Sair
          </button>
        </div>
      </header>
      <div className="layout">
        <nav className="menu" aria-label="Menu principal">
          {MENU.map((m) => (
            <button key={m.id} className={`menu-item ${m.sub ? 'sub' : ''} ${aba === m.id ? 'ativo' : ''}`} onClick={() => setAba(m.id)}>
              {m.rotulo}
            </button>
          ))}
        </nav>
        <main>
          {aba === 'competitividade' && <AbaCompetitividade irParaImportacao={() => setAba('importacao')} />}
          {aba === 'importacao' && <AbaImportacao />}
          {aba === 'jadlog' && <AbaJadlog />}
          {aba === 'prazos' && <AbaPrazosManuseio email={usuario.email} />}
          {aba === 'transportadoras' && <AbaTransportadoras email={usuario.email} />}
          {aba === 'cotacao' && (
            <Suspense fallback={<p className="suave">Carregando…</p>}>
              <AbaCotacao email={usuario.email} />
            </Suspense>
          )}
          {aba === 'auditoria' && (
            <Suspense fallback={<p className="suave">Carregando…</p>}>
              <AbaAuditoria email={usuario.email} />
            </Suspense>
          )}
          {aba === 'auditoria_historico' && (
            <Suspense fallback={<p className="suave">Carregando…</p>}>
              <AbaAuditoriaHistorico />
            </Suspense>
          )}
        </main>
      </div>
    </>
  )
}

/** Tela de abertura enquanto o login é conferido no Supabase. Se demorar, explica o motivo em vez de ficar em branco. */
function Carregando() {
  const [lento, setLento] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setLento(true), 5000)
    return () => clearTimeout(t)
  }, [])
  return (
    <div className="login">
      <div className="card" style={{ textAlign: 'center' }}>
        <img src="/logo-multimoveis.png" alt="Multimóveis 30 anos" />
        {!lento ? (
          <p className="suave">Carregando…</p>
        ) : (
          <>
            <div className="aviso" style={{ textAlign: 'left' }}>
              O servidor de dados (Supabase) está demorando para responder. Isso costuma ser passageiro e não é um problema do
              sistema: aguarde 1 ou 2 minutos. A página continua tentando sozinha.
            </div>
            <button className="btn primario" style={{ marginTop: 12 }} onClick={() => window.location.reload()}>
              Tentar de novo
            </button>
          </>
        )}
      </div>
    </div>
  )
}

function NovaSenha({ aoConcluir }: { aoConcluir: () => void }) {
  const [senha, setSenha] = useState('')
  const [erro, setErro] = useState('')
  return (
    <div className="login">
      <div className="card">
        <img src="/logo-multimoveis.png" alt="Multimóveis 30 anos" />
        <h2>Definir nova senha</h2>
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            if (senha.length < 8) return setErro('Use ao menos 8 caracteres.')
            try {
              await definirSenha(senha)
              aoConcluir()
            } catch (err) {
              setErro((err as Error).message)
            }
          }}
        >
          <input type="password" autoComplete="new-password" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="Nova senha" />
          {erro && <p className="erro">{erro}</p>}
          <button className="btn primario">Salvar senha</button>
        </form>
      </div>
    </div>
  )
}
