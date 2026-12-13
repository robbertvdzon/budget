// Service worker van Budget: alleen voor pushberichten. Er wordt bewust niets in een cache
// gezet, zodat de app altijd de nieuwste versie en de nieuwste bedragen laat zien.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch (error) {
    data = { title: 'Budget', body: event.data ? event.data.text() : '' }
  }
  event.waitUntil(self.registration.showNotification(data.title || 'Budget', {
    body: data.body || '',
    tag: data.tag || undefined,
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    data: { url: data.url || '#/' },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL('/' + ((event.notification.data && event.notification.data.url) || ''), self.location.origin).href
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
    for (const client of windows) {
      if ('focus' in client) {
        if ('navigate' in client) client.navigate(target)
        return client.focus()
      }
    }
    return self.clients.openWindow(target)
  }))
})
