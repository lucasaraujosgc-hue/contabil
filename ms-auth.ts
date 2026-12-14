import { broadcastResponseToMainFrame } from '@azure/msal-browser/redirect-bridge';

broadcastResponseToMainFrame().catch((e) => {
  const el = document.getElementById('msg');
  if (el) el.textContent = 'Não foi possível concluir o login. Feche esta janela e tente de novo. (' + (e?.message || e) + ')';
});
