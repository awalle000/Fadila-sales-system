// Register Service Worker for installable PWA functionality (online-first)
export function registerServiceWorker() {
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js')
        .then((registration) => {
          console.log('✅ Service Worker registered:', registration.scope);

          setInterval(() => {
            registration.update();
          }, 5 * 60 * 1000);

          registration.addEventListener('updatefound', () => {
            const newWorker = registration.installing;
            if (!newWorker) return;

            newWorker.addEventListener('statechange', () => {
              if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                sessionStorage.setItem('sw-update-available', 'true');

                const existingBanner = document.getElementById('sw-update-banner');
                if (existingBanner) existingBanner.remove();

                const updateBanner = document.createElement('div');
                updateBanner.id = 'sw-update-banner';
                updateBanner.innerHTML = `
                  <div style="
                    position: fixed;
                    top: 10px;
                    right: 10px;
                    background: #007bff;
                    color: white;
                    padding: 12px 20px;
                    border-radius: 8px;
                    box-shadow: 0 2px 10px rgba(0,0,0,0.2);
                    z-index: 10000;
                    font-family: Arial, sans-serif;
                    font-size: 14px;
                    display: flex;
                    align-items: center;
                    gap: 15px;
                  ">
                    <span>🔄 New version available</span>
                    <button id="sw-reload-btn" style="
                      background: white;
                      color: #007bff;
                      border: none;
                      padding: 6px 12px;
                      border-radius: 4px;
                      cursor: pointer;
                      font-weight: 600;
                    ">Update</button>
                    <button id="sw-dismiss-btn" style="
                      background: transparent;
                      color: white;
                      border: 1px solid white;
                      padding: 6px 12px;
                      border-radius: 4px;
                      cursor: pointer;
                    ">Later</button>
                  </div>
                `;
                document.body.appendChild(updateBanner);
                document.getElementById('sw-reload-btn')?.addEventListener('click', () => {
                  window.location.reload();
                });
                document.getElementById('sw-dismiss-btn')?.addEventListener('click', () => {
                  updateBanner.remove();
                });
              }
            });
          });
        })
        .catch((error) => {
          console.error('❌ Service Worker registration failed:', error);
        });
    });
  }
}

export function unregisterServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready
      .then((registration) => registration.unregister())
      .catch((error) => console.error('❌ Service Worker unregistration failed:', error));
  }
}
