# Localizador GPS (Capacitor + Firebase + OpenStreetMap)

## 1. Firebase
1. Em https://console.firebase.google.com crie um projeto.
2. **Authentication** → ativar "Email/palavra-passe" (o app usa `telefone@localizador.app` como login).
3. **Firestore Database** → criar base de dados → separador **Regras** → colar o conteúdo de `firestore.rules` → Publicar.
4. **Definições do projeto → As suas apps → Web** → copiar a config para `src/firebase-config.js`.

## 2. Instalar e testar no browser
    npm install
    npm run dev

## 3. Gerar o APK (precisa de Android Studio + JDK 17)
    npm run build
    npx cap add android
    npm run android        # sincroniza e abre o Android Studio

No Android Studio: **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
Confirme em `android/app/src/main/AndroidManifest.xml` as permissões
`ACCESS_FINE_LOCATION` e `ACCESS_COARSE_LOCATION`.

## Como funciona
- **Pedido**: A procura o número de B → cria `requests` (pendente).
- **Autorização**: B aceita → só então B escreve a posição em `locations/{pedido}` e A pode lê-la (regras do Firestore).
- **Parar/Bloquear**: muda o estado do pedido; o acesso termina de imediato.
- **Endereço**: geocodificação inversa via Nominatim (OpenStreetMap), com limite de 1 pedido a cada 15 s.

## Limitações conhecidas
- A partilha só funciona com o app aberto. Em segundo plano é preciso um serviço em primeiro plano (plugin `@capacitor-community/background-geolocation`).
- Notificações são dentro da app; para avisos com a app fechada, adicione Firebase Cloud Messaging.
- O login por telefone não verifica o número por SMS; para produção use Firebase Phone Auth.
- Os mosaicos de tile.openstreetmap.org são para uso leve; para muito tráfego use um fornecedor de mapas.
