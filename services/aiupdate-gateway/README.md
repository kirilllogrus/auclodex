# auclaudex. Тестовый шлюз первого этапа

Клиент обращается к `https://agent-api.aiupdate.ru/v1` с ключом AI UPDATE. Он использует имя модели `default`. Шлюз назначает модель на сервере и передаёт поток через штатный транспорт Hermes. `hermes_transport.py` вызывает `agent.aiupdate_cascade.build_client` из существующей установки Hermes с её реквизитами Xray и проверкой TLS до OpenRouter.

1. В окружении Hermes добавьте каталог этого шлюза в `PYTHONPATH` и запустите `python -m uvicorn hermes_transport:app --host 127.0.0.1 --port 18083`. Нужны зависимости Hermes, включая его набор `web`. Задайте случайный `AIUPDATE_HERMES_BRIDGE_TOKEN` длиной минимум 32 ASCII-символа.
2. Запустите `bun server.mjs` на том же сервере. Передайте этот же токен и серверные переменные `AIUPDATE_AGENT_KEY`, `AIUPDATE_OPENROUTER_KEY`, `AIUPDATE_MODEL`, `AIUPDATE_TEST_EMAIL`. Для сквозного теста используйте заранее созданный ключ OpenRouter с конечным лимитом и моделью, которая поддерживает вызовы инструментов. Используйте отдельный ключ AI UPDATE для клиента.
3. Подключите `nginx-location.conf` в HTTPS-конфигурации домена на стенде. Сверьте существующие маршруты, проверьте `nginx -t`, затем примените конфигурацию. Оба внутренних порта предназначены для loopback.
4. Введите тестовый ключ AI UPDATE в Windows-клиент. Проверьте профиль, текстовый поток, вызов инструмента, отмену и исчерпание лимита.

Канал обновлений auclaudex ожидает `latest.yml` и файлы подписанного NSIS-релиза по пути `/api/client/updates/auclaudex/`. Имя издателя для проверки подписи должно совпадать с сертификатом. Публикуйте файлы установщика до манифеста. Канал и ключ модели независимы друг от друга.

Этот шлюз обслуживает один заранее созданный тестовый аккаунт. Регистрация, выпуск ключей, тарифы, платёжные операции и выдача QR-кода относятся к серверному этапу. Клиент ожидает `POST /v1/payments` с ответом `{id,status,amount,currency,qrPng}` и `GET /v1/payments/{id}` со статусом. `qrPng` содержит PNG в base64.

## Сборка клиента

Архив исходников содержит изменённые файлы для базы `eabc341b399bd8a0b81d1242763952d1bf1ca891` из `origin/dev`. Примените его поверх этой версии. На Windows x64 с Bun 1.4.4 и Node.js выполните из корня репозитория:

```powershell
bun install --frozen-lockfile
$env:OPENCODE_CHANNEL = 'prod'
$env:OPENCODE_VERSION = '2.4.4'
$env:OPENCODE_TARGET = 'windows-x64-baseline'
bun run --cwd packages/cli build --skip-install --skip-web-ui
$env:OPENCODE_TARGET = 'windows-x64'
bun run --cwd packages/desktop build
Push-Location packages/desktop
bunx electron-builder --win nsis --x64 --publish never --config electron-builder.config.ts
Pop-Location
```

Для распространения и проверки обновления нужен сертификат подписи Windows. Название издателя настраивается в `packages/desktop/electron-builder.config.ts`.
