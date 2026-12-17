// Praat met de backend. Het sessietoken staat in localStorage, zodat de app op de telefoon ingelogd blijft.
const TOKEN_KEY = 'budget.token'

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

// Opslag kan ontbreken of geblokkeerd zijn (privémodus, tests buiten de browser); dan werkt de app gewoon tot je hem sluit.
const storage = {
  read(): string {
    try {
      return localStorage.getItem(TOKEN_KEY) ?? ''
    } catch {
      return ''
    }
  },
  write(value: string) {
    try {
      if (value) localStorage.setItem(TOKEN_KEY, value)
      else localStorage.removeItem(TOKEN_KEY)
    } catch {
      // niets aan te doen
    }
  },
}

let token = storage.read()
let onUnauthorized: () => void = () => {}

export const session = {
  get token() {
    return token
  },
  set(value: string) {
    token = value
    storage.write(value)
  },
  onUnauthorized(handler: () => void) {
    onUnauthorized = handler
  },
}

export async function api<T>(path: string, body?: unknown, method?: string): Promise<T> {
  const headers: Record<string, string> = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let response: Response
  try {
    response = await fetch(`/api/v1${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    })
  } catch {
    throw new ApiError('Geen verbinding. Probeer het zo nog eens.', 0)
  }
  return answer<T>(response)
}

/** Stuurt één bestand in, bijvoorbeeld een creditcardafschrift. */
export async function upload<T>(path: string, file: File): Promise<T> {
  const form = new FormData()
  form.append('file', file, file.name)
  let response: Response
  try {
    // Geen eigen Content-Type: de browser zet er zelf de scheiding tussen de delen bij.
    response = await fetch(`/api/v1${path}`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form, cache: 'no-store' })
  } catch {
    throw new ApiError('Geen verbinding. Probeer het zo nog eens.', 0)
  }
  if (response.status === 413) throw new ApiError('Dit bestand is te groot.', 413)
  return answer<T>(response)
}

async function answer<T>(response: Response): Promise<T> {
  if (response.status === 401) {
    session.set('')
    onUnauthorized()
    throw new ApiError('Log opnieuw in.', 401)
  }
  if (!response.ok) {
    let message = `Er ging iets mis (${response.status}).`
    try {
      const data = await response.json()
      if (typeof data?.message === 'string' && data.message) message = data.message
    } catch {
      /* geen JSON; de algemene melding volstaat */
    }
    throw new ApiError(message, response.status)
  }
  return (await response.json()) as T
}
