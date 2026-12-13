import { useEffect, useRef, useState } from 'react'
import { api, session } from '../api'

interface GoogleId {
  initialize(options: Record<string, unknown>): void
  renderButton(element: HTMLElement, options: Record<string, unknown>): void
}
declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } }
  }
}

let script: Promise<void> | null = null
function loadGoogle(): Promise<void> {
  script ??= new Promise((resolve, reject) => {
    const element = document.createElement('script')
    element.src = 'https://accounts.google.com/gsi/client'
    element.async = true
    element.onload = () => resolve()
    element.onerror = () => reject(new Error('Google kon niet worden geladen.'))
    document.head.appendChild(element)
  })
  return script
}

/** Inloggen met Google. Wie mag inloggen staat op de lijst van de server. */
export function Login({ clientId, onDone, initialError }: { clientId: string; onDone: () => void; initialError?: string }) {
  const button = useRef<HTMLDivElement>(null)
  const [error, setError] = useState(initialError ?? '')
  // In een app op het beginscherm kan het inlogvenster van Google niet altijd terugpraten; dan helpt de omweg via de server.
  const [redirect, setRedirect] = useState(false)

  useEffect(() => {
    let cancelled = false
    loadGoogle().then(() => {
      if (cancelled || !button.current || !window.google) return
      window.google.accounts.id.initialize({
        client_id: clientId,
        ux_mode: redirect ? 'redirect' : 'popup',
        login_uri: `${window.location.origin}/api/v1/auth/google/redirect`,
        callback: async (response: { credential: string }) => {
          try {
            const result = await api<{ token: string }>('/auth/google', { idToken: response.credential })
            session.set(result.token)
            onDone()
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'Inloggen mislukt.')
          }
        },
      })
      button.current.innerHTML = ''
      window.google.accounts.id.renderButton(button.current, { theme: 'filled_blue', size: 'large', shape: 'pill', text: 'signin_with', locale: 'nl', width: 280 })
    }).catch((reason) => setError(reason instanceof Error ? reason.message : 'Google kon niet worden geladen.'))
    return () => {
      cancelled = true
    }
  }, [clientId, redirect])

  return (
    <div className="login">
      <img src="/icon.svg" alt="" width="84" height="84" />
      <h1>Budget</h1>
      <p className="muted">Zie in één oogopslag wat er nog te besteden is, en krijg een bericht als een budget op raakt.</p>
      <div ref={button} className="login-button" />
      {error && <p className="error" role="alert">{error === 'E-mailadres niet toegestaan' ? 'Dit Google-account heeft geen toegang tot dit huishoudboekje.' : error}</p>}
      {!redirect && <button className="link small" onClick={() => setRedirect(true)}>Gebeurt er niets na het inloggen? Probeer het zo</button>}
    </div>
  )
}
