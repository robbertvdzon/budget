import { api } from './api'

// Pushberichten: de service worker ontvangt ze, ook als de app dicht is.
export type PushStatus = 'unsupported' | 'install' | 'denied' | 'off' | 'on'

const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

function keyBytes(base64url: string): Uint8Array {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (base64url.length % 4)) % 4)
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
}
const text = (buffer: ArrayBuffer | null) => (buffer ? btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : '')

async function registration(): Promise<ServiceWorkerRegistration> {
  return (await navigator.serviceWorker.getRegistration('/')) ?? (await navigator.serviceWorker.register('/sw.js'))
}

export async function pushStatus(): Promise<PushStatus> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    // Op een iPhone bestaan pushberichten alleen voor een app die op het beginscherm staat.
    return ios() && !standalone() ? 'install' : 'unsupported'
  }
  if (Notification.permission === 'denied') return 'denied'
  const existing = await navigator.serviceWorker.getRegistration('/')
  const subscription = await existing?.pushManager.getSubscription()
  return subscription ? 'on' : 'off'
}

export async function enablePush(publicKey: string): Promise<PushStatus> {
  if (!publicKey) throw new Error('De server kan nog geen pushberichten versturen.')
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off'
  const worker = await registration()
  await navigator.serviceWorker.ready
  const existing = await worker.pushManager.getSubscription()
  // Een abonnement op een oude sleutel werkt niet meer; dan opnieuw aanmelden.
  if (existing && text(existing.options.applicationServerKey) !== publicKey) await existing.unsubscribe()
  const subscription = (await worker.pushManager.getSubscription()) ??
    (await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) as BufferSource }))
  await api('/push/subscribe', {
    endpoint: subscription.endpoint, p256dh: text(subscription.getKey('p256dh')), auth: text(subscription.getKey('auth')),
    device: navigator.userAgent.slice(0, 180),
  })
  return 'on'
}

export async function disablePush(): Promise<PushStatus> {
  const worker = await navigator.serviceWorker.getRegistration('/')
  const subscription = await worker?.pushManager.getSubscription()
  if (subscription) {
    await api('/push/unsubscribe', { endpoint: subscription.endpoint })
    await subscription.unsubscribe()
  }
  return 'off'
}

/** Stuurt een proefbericht naar dit toestel; geeft terug of de pushdienst het heeft aangenomen. */
export async function testPush(): Promise<boolean> {
  const worker = await navigator.serviceWorker.getRegistration('/')
  const subscription = await worker?.pushManager.getSubscription()
  if (!subscription) return false
  const { delivered } = await api<{ delivered: number }>('/push/test', { endpoint: subscription.endpoint })
  return delivered > 0
}

/** Houdt het abonnement bij de server bekend (de browser kan het stilletjes vernieuwen). */
export async function keepPushFresh(publicKey: string): Promise<void> {
  try {
    if ((await pushStatus()) === 'on' && publicKey) await enablePush(publicKey)
  } catch {
    /* niet erg; bij Meldingen is het opnieuw aan te zetten */
  }
}
