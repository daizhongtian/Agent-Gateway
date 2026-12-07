"use strict";

(() => {
  const languages = Object.freeze([
    { code: "zh", label: "简体中文", short: "中", locale: "zh-CN" },
    { code: "en", label: "English", short: "EN", locale: "en-US" },
    { code: "ja", label: "日本語", short: "日", locale: "ja-JP" },
    { code: "ko", label: "한국어", short: "한", locale: "ko-KR" },
    { code: "es", label: "Español", short: "ES", locale: "es-ES" },
    { code: "fr", label: "Français", short: "FR", locale: "fr-FR" },
    { code: "de", label: "Deutsch", short: "DE", locale: "de-DE" },
    { code: "pt", label: "Português", short: "PT", locale: "pt-BR" },
    { code: "tr", label: "Türkçe", short: "TR", locale: "tr-TR" },
  ]);

  // Column order matches the language picker after the Chinese source text.
  const workspaceMessages = {
    "共享 API": ["Share API", "API を共有", "API 공유", "Compartir API", "Partager l’API", "API teilen", "Compartilhar API", "API’yi paylaş"],
    "按调用设备的位置选择共享范围。": ["Choose a scope based on where clients connect from.", "接続する端末に合わせて共有範囲を選びます。", "호출 기기의 위치에 맞게 공유 범위를 선택하세요.", "Elige un alcance según la ubicación de los clientes.", "Choisissez une portée selon la provenance des clients.", "Freigabeumfang nach Standort der Clients wählen.", "Escolha o alcance conforme a origem dos clientes.", "İstemcilerin konumuna göre kapsamı seçin."],
    "共享范围": ["Sharing scope", "共有範囲", "공유 범위", "Alcance del uso compartido", "Portée du partage", "Freigabeumfang", "Alcance do compartilhamento", "Paylaşım kapsamı"],
    "仅本机": ["This computer only", "このコンピューターのみ", "이 컴퓨터만", "Solo este equipo", "Cet ordinateur uniquement", "Nur dieser Computer", "Somente este computador", "Yalnızca bu bilgisayar"],
    "局域网": ["Local network", "ローカルネットワーク", "로컬 네트워크", "Red local", "Réseau local", "Lokales Netzwerk", "Rede local", "Yerel ağ"],
    "Tailscale 私有网络": ["Private Tailscale network", "Tailscale プライベートネットワーク", "Tailscale 사설 네트워크", "Red privada de Tailscale", "Réseau privé Tailscale", "Privates Tailscale-Netzwerk", "Rede privada do Tailscale", "Özel Tailscale ağı"],
    "公网": ["Public internet", "インターネット", "공개 인터넷", "Internet público", "Internet public", "Öffentliches Internet", "Internet pública", "Genel internet"],
    "启用局域网共享": ["Enable LAN sharing", "LAN 共有を有効にする", "로컬 네트워크 공유 켜기", "Activar uso compartido en LAN", "Activer le partage sur le réseau local", "LAN-Freigabe aktivieren", "Ativar compartilhamento em LAN", "Yerel ağ paylaşımını etkinleştir"],
    "局域网共享已开启": ["LAN sharing is on", "LAN 共有が有効です", "로컬 네트워크 공유 켜짐", "Uso compartido en LAN activado", "Partage sur le réseau local activé", "LAN-Freigabe ist aktiv", "Compartilhamento em LAN ativado", "Yerel ağ paylaşımı açık"],
    "启用 Tailscale 共享": ["Enable Tailscale sharing", "Tailscale 共有を有効にする", "Tailscale 공유 켜기", "Activar uso compartido en Tailscale", "Activer le partage via Tailscale", "Tailscale-Freigabe aktivieren", "Ativar compartilhamento via Tailscale", "Tailscale paylaşımını etkinleştir"],
    "Tailscale 共享已开启": ["Tailscale sharing is on", "Tailscale 共有が有効です", "Tailscale 공유 켜짐", "Uso compartido en Tailscale activado", "Partage via Tailscale activé", "Tailscale-Freigabe ist aktiv", "Compartilhamento via Tailscale ativado", "Tailscale paylaşımı açık"],
    "Tailscale 设置帮助": ["Tailscale setup help", "Tailscale 設定ヘルプ", "Tailscale 설정 도움말", "Ayuda de configuración de Tailscale", "Aide à la configuration de Tailscale", "Hilfe zur Tailscale-Einrichtung", "Ajuda para configurar o Tailscale", "Tailscale kurulum yardımı"],
    "同一 Wi-Fi 或局域网内可以通过 HTTP 调用。请使用可信网络。": ["Devices on the same Wi-Fi or LAN can connect over HTTP. Use a trusted network.", "同じ Wi-Fi または LAN から HTTP で接続できます。信頼できるネットワークを使用してください。", "같은 Wi-Fi 또는 LAN에서 HTTP로 연결할 수 있습니다. 신뢰할 수 있는 네트워크를 사용하세요.", "Los equipos en la misma red Wi-Fi o LAN pueden conectarse por HTTP. Usa una red de confianza.", "Les appareils sur le même Wi-Fi ou réseau local peuvent se connecter en HTTP. Utilisez un réseau de confiance.", "Geräte im selben WLAN oder LAN können sich per HTTP verbinden. Verwende ein vertrauenswürdiges Netzwerk.", "Dispositivos no mesmo Wi-Fi ou LAN podem se conectar por HTTP. Use uma rede confiável.", "Aynı Wi-Fi veya yerel ağdaki cihazlar HTTP ile bağlanabilir. Güvenilir bir ağ kullanın."],
    "获准访问此设备的 Tailscale 用户可通过 HTTPS 调用。": ["Tailscale users with access to this device can connect over HTTPS.", "この端末へのアクセスを許可された Tailscale ユーザーは HTTPS で接続できます。", "이 기기에 접근 권한이 있는 Tailscale 사용자는 HTTPS로 연결할 수 있습니다.", "Los usuarios de Tailscale con acceso a este dispositivo pueden conectarse por HTTPS.", "Les utilisateurs Tailscale autorisés à accéder à cet appareil peuvent se connecter en HTTPS.", "Tailscale-Nutzer mit Zugriff auf dieses Gerät können sich per HTTPS verbinden.", "Usuários do Tailscale com acesso a este dispositivo podem se conectar por HTTPS.", "Bu cihaza erişimi olan Tailscale kullanıcıları HTTPS ile bağlanabilir."],
    "在已连接 Tailscale 的电脑运行示例。共享时请保持 Agent Gateway 运行。": ["Run the example on a computer connected to Tailscale. Keep Agent Gateway running.", "Tailscale に接続した端末でサンプルを実行してください。Agent Gateway は起動したままにしてください。", "Tailscale에 연결된 컴퓨터에서 예제를 실행하세요. Agent Gateway를 계속 실행해 두세요.", "Ejecuta el ejemplo en un equipo conectado a Tailscale. Mantén Agent Gateway en ejecución.", "Exécutez l’exemple sur un ordinateur connecté à Tailscale. Laissez Agent Gateway en cours d’exécution.", "Führe das Beispiel auf einem mit Tailscale verbundenen Computer aus. Lass Agent Gateway weiterlaufen.", "Execute o exemplo em um computador conectado ao Tailscale. Mantenha o Agent Gateway em execução.", "Örneği Tailscale’e bağlı bir bilgisayarda çalıştırın. Agent Gateway’i açık tutun."],
    "请先安装 Windows 版 Tailscale。": ["Install Tailscale for Windows first.", "先に Windows 版 Tailscale をインストールしてください。", "Windows용 Tailscale을 먼저 설치하세요.", "Instala primero Tailscale para Windows.", "Installez d’abord Tailscale pour Windows.", "Installiere zuerst Tailscale für Windows.", "Instale primeiro o Tailscale para Windows.", "Önce Windows için Tailscale’i yükleyin."],
    "请在 Tailscale 客户端登录并连接私有网络。": ["Sign in to Tailscale and connect to your private network.", "Tailscale にログインし、プライベートネットワークに接続してください。", "Tailscale에 로그인하고 사설 네트워크에 연결하세요.", "Inicia sesión en Tailscale y conéctate a tu red privada.", "Connectez-vous à Tailscale et rejoignez votre réseau privé.", "Melde dich bei Tailscale an und verbinde dich mit deinem privaten Netzwerk.", "Entre no Tailscale e conecte-se à sua rede privada.", "Tailscale’de oturum açıp özel ağınıza bağlanın."],
    "请在 Tailscale 管理台启用 MagicDNS 和 HTTPS 证书。": ["Enable MagicDNS and HTTPS certificates in the Tailscale admin console.", "Tailscale 管理コンソールで MagicDNS と HTTPS 証明書を有効にしてください。", "Tailscale 관리 콘솔에서 MagicDNS와 HTTPS 인증서를 활성화하세요.", "Activa MagicDNS y los certificados HTTPS en la consola de Tailscale.", "Activez MagicDNS et les certificats HTTPS dans la console Tailscale.", "Aktiviere MagicDNS und HTTPS-Zertifikate in der Tailscale-Verwaltung.", "Ative o MagicDNS e os certificados HTTPS no console do Tailscale.", "Tailscale yönetim konsolunda MagicDNS ve HTTPS sertifikalarını etkinleştirin."],
    "Tailscale 端口 8443 已被占用。请先在 Tailscale 中检查此端口。": ["Tailscale port 8443 is in use. Check this port in Tailscale.", "Tailscale のポート 8443 は使用中です。Tailscale でこのポートを確認してください。", "Tailscale 포트 8443이 사용 중입니다. Tailscale에서 이 포트를 확인하세요.", "El puerto 8443 de Tailscale está en uso. Comprueba el puerto en Tailscale.", "Le port 8443 de Tailscale est utilisé. Vérifiez ce port dans Tailscale.", "Tailscale-Port 8443 ist belegt. Prüfe den Port in Tailscale.", "A porta 8443 do Tailscale está em uso. Verifique a porta no Tailscale.", "Tailscale 8443 bağlantı noktası kullanımda. Bağlantı noktasını Tailscale’de denetleyin."],
    "私有 HTTPS 地址未就绪。请检查 Tailscale 后重试。": ["The private HTTPS address is unavailable. Check Tailscale and try again.", "プライベート HTTPS アドレスを利用できません。Tailscale を確認して再試行してください。", "비공개 HTTPS 주소를 사용할 수 없습니다. Tailscale을 확인한 후 다시 시도하세요.", "La dirección HTTPS privada no está disponible. Comprueba Tailscale y vuelve a intentarlo.", "L’adresse HTTPS privée est indisponible. Vérifiez Tailscale et réessayez.", "Die private HTTPS-Adresse ist nicht verfügbar. Prüfe Tailscale und versuche es erneut.", "O endereço HTTPS privado está indisponível. Verifique o Tailscale e tente novamente.", "Özel HTTPS adresi kullanılamıyor. Tailscale’i denetleyip yeniden deneyin."],
    "Tailscale 共享已断开。请检查连接后重新开启。": ["Tailscale sharing disconnected. Check the connection and restart sharing.", "Tailscale 共有が切断されました。接続を確認して共有を再開してください。", "Tailscale 공유 연결이 끊겼습니다. 연결을 확인하고 공유를 다시 켜세요.", "El uso compartido de Tailscale se interrumpió. Comprueba la conexión y vuelve a activarlo.", "Le partage via Tailscale a été interrompu. Vérifiez la connexion et relancez le partage.", "Die Tailscale-Freigabe wurde getrennt. Prüfe die Verbindung und starte die Freigabe erneut.", "O compartilhamento via Tailscale foi desconectado. Verifique a conexão e reative o compartilhamento.", "Tailscale paylaşımı kesildi. Bağlantıyı denetleyip paylaşımı yeniden başlatın."],
    "无法检测 Tailscale。请确认客户端正在运行。": ["Tailscale status is unavailable. Make sure the client is running.", "Tailscale の状態を取得できません。クライアントが起動しているか確認してください。", "Tailscale 상태를 확인할 수 없습니다. 클라이언트가 실행 중인지 확인하세요.", "No se pudo consultar Tailscale. Comprueba que el cliente esté en ejecución.", "L’état de Tailscale est indisponible. Vérifiez que le client est en cours d’exécution.", "Der Tailscale-Status ist nicht verfügbar. Stelle sicher, dass der Client läuft.", "Não foi possível verificar o Tailscale. Confirme se o cliente está em execução.", "Tailscale durumu alınamıyor. İstemcinin çalıştığından emin olun."],
    "无法停止当前共享。请检查现有公网 Host 设置。": ["Unable to stop sharing. Check your public Host settings.", "現在の共有を停止できません。公開ホストの設定を確認してください。", "현재 공유를 중지할 수 없습니다. 공개 호스트 설정을 확인하세요.", "No se pudo dejar de compartir. Comprueba la configuración del host público.", "Impossible d’arrêter le partage. Vérifiez les paramètres de l’hôte public.", "Die Freigabe konnte nicht beendet werden. Prüfe die Einstellungen des öffentlichen Hosts.", "Não foi possível parar o compartilhamento. Verifique as configurações do host público.", "Paylaşım durdurulamadı. Genel ana makine ayarlarını denetleyin."],
    "公网共享已开启": ["Public sharing is on", "インターネット共有が有効です", "공개 인터넷 공유 켜짐", "Uso compartido público activado", "Partage public activé", "Öffentliche Freigabe ist aktiv", "Compartilhamento público ativado", "Genel paylaşım açık"],
    "内网中继已开启": ["Private Relay is on", "社内 Relay が有効です", "사내망 릴레이 켜짐", "Relay privado activado", "Relais privé activé", "Privates Relay ist aktiv", "Relay privado ativado", "Özel Relay açık"],
    "网络适配器": ["Network adapter", "ネットワークアダプター", "네트워크 어댑터", "Adaptador de red", "Carte réseau", "Netzwerkadapter", "Adaptador de rede", "Ağ bağdaştırıcısı"],
    "切换网络适配器": ["Switch network adapter", "ネットワークアダプターを切り替える", "네트워크 어댑터 전환", "Cambiar adaptador de red", "Changer de carte réseau", "Netzwerkadapter wechseln", "Trocar adaptador de rede", "Ağ bağdaştırıcısını değiştir"],
    "中继共享": ["Relay sharing", "Relay 共有", "릴레이 공유", "Compartir mediante Relay", "Partage via Relay", "Freigabe über Relay", "Compartilhamento via Relay", "Relay üzerinden paylaşım"],
    "自建服务器 · 高级设置": ["Self-hosted server · Advanced", "自前サーバー · 詳細設定", "자체 호스팅 서버 · 고급", "Servidor propio · Avanzado", "Serveur auto-hébergé · Avancé", "Eigener Server · Erweitert", "Servidor próprio · Avançado", "Kendi sunucunuz · Gelişmiş"],
    "服务器类型": ["Server type", "サーバーの種類", "서버 유형", "Tipo de servidor", "Type de serveur", "Servertyp", "Tipo de servidor", "Sunucu türü"],
    "官方平台": ["Official platform", "公式プラットフォーム", "공식 플랫폼", "Plataforma oficial", "Plateforme officielle", "Offizielle Plattform", "Plataforma oficial", "Resmî platform"],
    "内网自建": ["Self-hosted on LAN", "社内ネットワークで運用", "사내망 자체 호스팅", "Servidor propio en la red local", "Auto-hébergement sur le réseau local", "Eigener Server im LAN", "Servidor próprio na rede local", "Yerel ağda kendi sunucunuz"],
    "公网自建": ["Self-hosted on internet", "インターネットで運用", "공개망 자체 호스팅", "Servidor propio en Internet", "Auto-hébergement sur Internet", "Eigener Server im Internet", "Servidor próprio na internet", "İnternette kendi sunucunuz"],
    "平台地址": ["Platform address", "プラットフォームのアドレス", "플랫폼 주소", "Dirección de la plataforma", "Adresse de la plateforme", "Plattformadresse", "Endereço da plataforma", "Platform adresi"],
    "检查并登录": ["Check and sign in", "確認してログイン", "확인 후 로그인", "Comprobar e iniciar sesión", "Vérifier et se connecter", "Prüfen und anmelden", "Verificar e entrar", "Kontrol et ve giriş yap"],
    "检查连接": ["Check connection", "接続を確認", "연결 확인", "Comprobar conexión", "Vérifier la connexion", "Verbindung prüfen", "Verificar conexão", "Bağlantıyı kontrol et"],
    "在浏览器完成平台登录后，回到此处继续。": ["Finish signing in in your browser, then return here.", "ブラウザーでログインしてから、ここに戻ってください。", "브라우저에서 로그인한 뒤 여기로 돌아오세요.", "Inicia sesión en el navegador y vuelve aquí.", "Connectez-vous dans le navigateur, puis revenez ici.", "Melde dich im Browser an und kehre hierher zurück.", "Entre no navegador e volte para cá.", "Tarayıcıda giriş yaptıktan sonra buraya dönün."],
    "尚未共享": ["Sharing is off", "共有は停止中", "공유 꺼짐", "Uso compartido desactivado", "Partage désactivé", "Freigabe deaktiviert", "Compartilhamento desativado", "Paylaşım kapalı"],
    "设备配对": ["Device pairing", "デバイスのペアリング", "기기 페어링", "Vinculación del dispositivo", "Appairage de l’appareil", "Gerätekopplung", "Pareamento do dispositivo", "Cihaz eşleme"],
    "待配对": ["Not paired", "未ペアリング", "페어링 전", "Sin vincular", "Non appairé", "Nicht gekoppelt", "Não pareado", "Eşlenmedi"],
    "已配对": ["Paired", "ペアリング済み", "페어링됨", "Vinculado", "Appairé", "Gekoppelt", "Pareado", "Eşlendi"],
    "转发连接": ["Relay connection", "Relay 接続", "릴레이 연결", "Conexión al Relay", "Connexion au relais", "Relay-Verbindung", "Conexão com o Relay", "Relay bağlantısı"],
    "启用共享": ["Enable sharing", "共有を有効にする", "공유 켜기", "Activar uso compartido", "Activer le partage", "Freigabe aktivieren", "Ativar compartilhamento", "Paylaşımı etkinleştir"],
    "停止共享": ["Stop sharing", "共有を停止", "공유 중지", "Dejar de compartir", "Arrêter le partage", "Freigabe beenden", "Parar compartilhamento", "Paylaşımı durdur"],
    "已停止共享。": ["Sharing stopped.", "共有を停止しました。", "공유를 중지했습니다.", "Se ha dejado de compartir.", "Le partage a été arrêté.", "Freigabe beendet.", "Compartilhamento interrompido.", "Paylaşım durduruldu."],
    "正在处理共享…": ["Updating sharing…", "共有設定を更新中…", "공유 설정 업데이트 중…", "Actualizando uso compartido…", "Mise à jour du partage…", "Freigabe wird aktualisiert…", "Atualizando compartilhamento…", "Paylaşım güncelleniyor…"],
    "共享已就绪": ["Ready to share", "共有の準備完了", "공유 준비 완료", "Listo para compartir", "Prêt à partager", "Freigabe bereit", "Pronto para compartilhar", "Paylaşım hazır"],
    "共享待验证": ["Sharing pending verification", "共有の検証待ち", "공유 확인 대기 중", "Uso compartido pendiente de verificación", "Partage en attente de vérification", "Freigabeprüfung ausstehend", "Compartilhamento aguardando verificação", "Paylaşım doğrulama bekliyor"],
    "开启本机 Host": ["Enable local Host", "ローカル Host を有効にする", "로컬 호스트 켜기", "Activar Host local", "Activer l’hôte local", "Lokalen Host aktivieren", "Ativar Host local", "Yerel sunucuyu etkinleştir"],
    "调用信息": ["Connection details", "接続情報", "연결 정보", "Datos de conexión", "Informations de connexion", "Verbindungsdaten", "Dados da conexão", "Bağlantı bilgileri"],
    "API 地址": ["API address", "API アドレス", "API 주소", "Dirección API", "Adresse API", "API-Adresse", "Endereço da API", "API adresi"],
    "共享就绪后显示": ["Available once sharing is ready", "共有の準備ができると表示されます", "공유 준비가 되면 표시됨", "Disponible cuando se active el uso compartido", "Disponible une fois le partage activé", "Verfügbar, sobald die Freigabe bereit ist", "Disponível após ativar o compartilhamento", "Paylaşım hazır olduğunda gösterilir"],
    "复制 Gateway Key": ["Copy Gateway Key", "Gateway Key をコピー", "Gateway Key 복사", "Copiar clave del gateway", "Copier la clé de passerelle", "Gateway-Schlüssel kopieren", "Copiar chave do gateway", "Ağ geçidi anahtarını kopyala"],
    "共享就绪后，在另一台电脑上运行调用示例。": ["When sharing is ready, run the example on another computer.", "共有の準備ができたら、別のコンピューターでサンプルを実行してください。", "공유 준비가 되면 다른 컴퓨터에서 예제를 실행하세요.", "Cuando esté listo, ejecuta el ejemplo en otro equipo.", "Une fois le partage prêt, exécutez l’exemple sur un autre ordinateur.", "Sobald die Freigabe bereit ist, das Beispiel auf einem anderen Computer ausführen.", "Quando estiver pronto, execute o exemplo em outro computador.", "Paylaşım hazır olduğunda örneği başka bir bilgisayarda çalıştırın."],
    "请先创建或选择一枚可用的 Gateway Key。": ["Create or select an active Gateway Key.", "有効な Gateway Key を作成または選択してください。", "활성 Gateway Key를 만들거나 선택하세요.", "Crea o selecciona una clave del gateway activa.", "Créez ou sélectionnez une clé de passerelle active.", "Einen aktiven Gateway-Schlüssel erstellen oder auswählen.", "Crie ou selecione uma chave do gateway ativa.", "Etkin bir ağ geçidi anahtarı oluşturun veya seçin."],
    "调用方需接入公司网络或 VPN。运行示例，按提示粘贴 Key。": ["Join the company network or VPN, run the example, and paste the key when prompted.", "会社のネットワークまたは VPN に接続し、サンプルを実行してキーを入力してください。", "회사 네트워크나 VPN에 접속한 뒤 예제를 실행하고 키를 붙여 넣으세요.", "Conéctate a la red de la empresa o a la VPN, ejecuta el ejemplo y pega la clave.", "Connectez-vous au réseau de l’entreprise ou au VPN, exécutez l’exemple et collez la clé.", "Mit dem Firmennetzwerk oder VPN verbinden, das Beispiel ausführen und den Schlüssel einfügen.", "Conecte-se à rede da empresa ou à VPN, execute o exemplo e cole a chave.", "Şirket ağına veya VPN’e bağlanın, örneği çalıştırın ve anahtarı yapıştırın."],
    "在另一台电脑运行示例，按提示粘贴 Key。": ["Run the example on another computer and paste the key when prompted.", "別のコンピューターでサンプルを実行し、キーを入力してください。", "다른 컴퓨터에서 예제를 실행하고 키를 붙여 넣으세요.", "Ejecuta el ejemplo en otro equipo y pega la clave.", "Exécutez l’exemple sur un autre ordinateur et collez la clé.", "Das Beispiel auf einem anderen Computer ausführen und den Schlüssel einfügen.", "Execute o exemplo em outro computador e cole a chave.", "Örneği başka bir bilgisayarda çalıştırın ve anahtarı yapıştırın."],
    "复制测试命令": ["Copy test command", "テストコマンドをコピー", "테스트 명령 복사", "Copiar comando de prueba", "Copier la commande de test", "Testbefehl kopieren", "Copiar comando de teste", "Test komutunu kopyala"],
    "设置共享服务器": ["Set sharing server", "共有サーバーを設定", "공유 서버 설정", "Configurar servidor compartido", "Configurer le serveur de partage", "Freigabeserver einrichten", "Configurar servidor de compartilhamento", "Paylaşım sunucusunu ayarla"],
    "返回共享引导": ["Back to sharing setup", "共有設定に戻る", "공유 설정으로 돌아가기", "Volver a la configuración de uso compartido", "Revenir à la configuration du partage", "Zur Freigabeeinrichtung zurück", "Voltar à configuração de compartilhamento", "Paylaşım ayarlarına dön"],
    "公司平台首页": ["Company platform homepage", "会社のプラットフォームのホーム", "회사 플랫폼 홈", "Inicio de la plataforma de la empresa", "Accueil de la plateforme de l’entreprise", "Startseite der Unternehmensplattform", "Página inicial da plataforma da empresa", "Şirket platformunun ana sayfası"],
    "查看内网 Host": ["View LAN Host", "社内ネットワークの Host を表示", "사내망 호스트 보기", "Ver Host de la red local", "Voir l’hôte du réseau local", "LAN-Host anzeigen", "Ver Host da rede local", "Yerel ağ sunucusunu göster"],
    "内网 Host": ["LAN Host", "社内ネットワークの Host", "사내망 호스트", "Host de la red local", "Hôte du réseau local", "LAN-Host", "Host da rede local", "Yerel ağ sunucusu"],
    "检测内网连接": ["Check LAN connection", "社内ネットワークの接続を確認", "사내망 연결 확인", "Comprobar conexión de red local", "Vérifier la connexion au réseau local", "LAN-Verbindung prüfen", "Verificar conexão de rede local", "Yerel ağ bağlantısını kontrol et"],
    "工作区": ["Workspace", "ワークスペース", "작업 공간", "Espacio de trabajo", "Espace de travail", "Arbeitsbereich", "Área de trabalho", "Çalışma alanı"],
    "打开导航": ["Open navigation", "ナビゲーションを開く", "탐색 열기", "Abrir navegación", "Ouvrir la navigation", "Navigation öffnen", "Abrir navegação", "Gezinmeyi aç"],
    "关闭": ["Close", "閉じる", "닫기", "Cerrar", "Fermer", "Schließen", "Fechar", "Kapat"],
    "网关总览": ["Gateway overview", "ゲートウェイの概要", "게이트웨이 개요", "Resumen del gateway", "Vue d’ensemble de la passerelle", "Gateway-Übersicht", "Visão geral do gateway", "Ağ geçidine genel bakış"],
    "本机网关": ["Local gateway", "ローカルゲートウェイ", "로컬 게이트웨이", "Gateway local", "Passerelle locale", "Lokales Gateway", "Gateway local", "Yerel ağ geçidi"],
    "模型连接": ["Model connections", "モデル接続", "모델 연결", "Conexiones de modelos", "Connexions aux modèles", "Modellverbindungen", "Conexões de modelos", "Model bağlantıları"],
    "调用与用量": ["Requests & usage", "リクエストと使用量", "요청 및 사용량", "Solicitudes y uso", "Requêtes et utilisation", "Anfragen und Nutzung", "Solicitações e uso", "İstekler ve kullanım"],
    "任务测试台": ["Task workbench", "タスクテスト", "작업 테스트", "Pruebas de tareas", "Test de tâches", "Aufgabentest", "Teste de tarefas", "Görev testi"],
    "本机服务与外部应用的调用概况。": ["Local service status and requests from your apps.", "ローカルサービスと外部アプリからのリクエストの状況。", "로컬 서비스와 외부 앱 요청 현황입니다.", "Estado local y solicitudes de tus aplicaciones.", "État du service local et requêtes de vos applications.", "Lokaler Dienststatus und Anfragen deiner Apps.", "Status local e solicitações dos seus aplicativos.", "Yerel hizmet durumu ve uygulamalarınızdan gelen istekler."],
    "连接服务商，选择此账号可用的模型。": ["Connect a provider to choose a model available to your account.", "プロバイダーに接続して、アカウントで利用できるモデルを選びます。", "공급자에 연결하여 계정에서 사용할 모델을 선택하세요.", "Conecta un proveedor y elige un modelo de tu cuenta.", "Connectez un fournisseur pour choisir un modèle disponible sur votre compte.", "Verbinde einen Anbieter und wähle ein für dein Konto verfügbares Modell.", "Conecte um provedor e escolha um modelo disponível na sua conta.", "Hesabınızdaki modellerden birini seçmek için sağlayıcı bağlayın."],
    "每枚 Key 绑定一个服务商和模型。": ["Each key is bound to one provider and model.", "各キーは1つのプロバイダーとモデルに紐付きます。", "각 키는 하나의 공급자 및 모델에 연결됩니다.", "Cada clave está vinculada a un proveedor y un modelo.", "Chaque clé est associée à un fournisseur et à un modèle.", "Jeder Schlüssel ist an einen Anbieter und ein Modell gebunden.", "Cada chave está vinculada a um provedor e um modelo.", "Her anahtar bir sağlayıcıya ve modele bağlıdır."],
    "查看外部调用和全部任务的累计用量。": ["Review external requests and total task usage.", "外部リクエストと全タスクの累計使用量を確認できます。", "외부 요청과 전체 작업의 누적 사용량을 확인합니다.", "Consulta las solicitudes externas y el uso total de tareas.", "Consultez les requêtes externes et l’utilisation cumulée des tâches.", "Externe Anfragen und die Gesamtnutzung aller Aufgaben ansehen.", "Veja solicitações externas e o uso total das tarefas.", "Dış istekleri ve toplam görev kullanımını inceleyin."],
    "使用本地会话运行任务。": ["Run tasks with your local session.", "ローカルセッションでタスクを実行します。", "로컬 세션으로 작업을 실행합니다.", "Ejecuta tareas con la sesión local.", "Exécutez des tâches dans votre session locale.", "Aufgaben in der lokalen Sitzung ausführen.", "Execute tarefas na sessão local.", "Görevleri yerel oturumunuzla çalıştırın."],
    "复制 API 地址": ["Copy API address", "API アドレスをコピー", "API 주소 복사", "Copiar dirección API", "Copier l’adresse API", "API-Adresse kopieren", "Copiar endereço da API", "API adresini kopyala"],
    "API 地址已复制。": ["API address copied.", "API アドレスをコピーしました。", "API 주소를 복사했습니다.", "Dirección API copiada.", "Adresse API copiée.", "API-Adresse kopiert.", "Endereço da API copiado.", "API adresi kopyalandı."],
    "连接模型": ["Connect a model", "モデルを接続", "모델 연결", "Conectar un modelo", "Connecter un modèle", "Modell verbinden", "Conectar modelo", "Model bağla"],
    "管理 Host": ["Manage host", "ホストを管理", "호스트 관리", "Gestionar host", "Gérer l’hôte", "Host verwalten", "Gerenciar host", "Sunucuyu yönet"],
    "可用 Gateway Key": ["Usable gateway keys", "利用可能なゲートウェイキー", "사용 가능한 게이트웨이 키", "Claves de gateway disponibles", "Clés de passerelle utilisables", "Nutzbare Gateway-Schlüssel", "Chaves de gateway disponíveis", "Kullanılabilir ağ geçidi anahtarları"],
    "管理密钥": ["Manage keys", "キーを管理", "키 관리", "Gestionar claves", "Gérer les clés", "Schlüssel verwalten", "Gerenciar chaves", "Anahtarları yönet"],
    "外部 API 调用": ["External API requests", "外部 API リクエスト", "외부 API 요청", "Solicitudes API externas", "Requêtes API externes", "Externe API-Anfragen", "Solicitações de API externas", "Harici API istekleri"],
    "外部调用 Token": ["External request tokens", "外部リクエストのトークン", "외부 요청 토큰", "Tokens de solicitudes externas", "Tokens des requêtes externes", "Token externer Anfragen", "Tokens de solicitações externas", "Harici istek tokenları"],
    "现有密钥，自上次重置": ["Current keys since last reset", "現在のキー・前回リセット以降", "현재 키 · 마지막 초기화 이후", "Claves actuales desde el último reinicio", "Clés actuelles depuis la réinitialisation", "Aktuelle Schlüssel seit letztem Zurücksetzen", "Chaves atuais desde a última redefinição", "Son sıfırlamadan beri mevcut anahtarlar"],
    "管理连接": ["Manage connections", "接続を管理", "연결 관리", "Gestionar conexiones", "Gérer les connexions", "Verbindungen verwalten", "Gerenciar conexões", "Bağlantıları yönet"],
    "服务商": ["Providers", "プロバイダー", "공급자", "Proveedores", "Fournisseurs", "Anbieter", "Provedores", "Sağlayıcılar"],
    "可用模型": ["Available models", "利用可能なモデル", "사용 가능한 모델", "Modelos disponibles", "Modèles disponibles", "Verfügbare Modelle", "Modelos disponíveis", "Kullanılabilir modeller"],
    "已连接": ["Connected", "接続済み", "연결됨", "Conectado", "Connecté", "Verbunden", "Conectado", "Bağlı"],
    "未连接": ["Not connected", "未接続", "연결 안 됨", "Sin conectar", "Non connecté", "Nicht verbunden", "Desconectado", "Bağlı değil"],
    "等待同步": ["Awaiting sync", "同期待ち", "동기화 대기", "Pendiente de sincronización", "En attente de synchronisation", "Synchronisierung ausstehend", "Aguardando sincronização", "Eşitleme bekleniyor"],
    "模型同步失败": ["Model sync failed", "モデルの同期に失敗", "모델 동기화 실패", "Error al sincronizar modelos", "Échec de synchronisation", "Modellsynchronisierung fehlgeschlagen", "Falha ao sincronizar modelos", "Model eşitleme başarısız"],
    "同步模型": ["Sync models", "モデルを同期", "모델 동기화", "Sincronizar modelos", "Synchroniser les modèles", "Modelle synchronisieren", "Sincronizar modelos", "Modelleri eşitle"],
    "更换密钥": ["Change key", "キーを変更", "키 변경", "Cambiar clave", "Changer la clé", "Schlüssel ändern", "Alterar chave", "Anahtarı değiştir"],
    "创建 Gateway Key": ["Create gateway key", "ゲートウェイキーを作成", "게이트웨이 키 만들기", "Crear clave de gateway", "Créer une clé de passerelle", "Gateway-Schlüssel erstellen", "Criar chave de gateway", "Ağ geçidi anahtarı oluştur"],
    "测试 Gateway Key": ["Test gateway key", "ゲートウェイキーをテスト", "게이트웨이 키 테스트", "Probar clave de gateway", "Tester la clé de passerelle", "Gateway-Schlüssel testen", "Testar chave do gateway", "Ağ geçidi anahtarını test et"],
    "测试此 Key": ["Test this key", "このキーをテスト", "이 키 테스트", "Probar esta clave", "Tester cette clé", "Schlüssel testen", "Testar esta chave", "Bu anahtarı test et"],
    "绑定模型": ["Bound model", "紐付けられたモデル", "연결된 모델", "Modelo vinculado", "Modèle associé", "Gebundenes Modell", "Modelo vinculado", "Bağlı model"],
    "测试消息": ["Test message", "テストメッセージ", "테스트 메시지", "Mensaje de prueba", "Message de test", "Testnachricht", "Mensagem de teste", "Test mesajı"],
    "输入一条测试消息": ["Enter a test message", "テストメッセージを入力", "테스트 메시지 입력", "Escribe un mensaje de prueba", "Saisissez un message de test", "Testnachricht eingeben", "Digite uma mensagem de teste", "Bir test mesajı girin"],
    "发送测试消息": ["Send test message", "テストメッセージを送信", "테스트 메시지 보내기", "Enviar mensaje de prueba", "Envoyer le message de test", "Testnachricht senden", "Enviar mensagem de teste", "Test mesajını gönder"],
    "请只回复 OK。": ["Reply with OK only.", "OK だけ返してください。", "OK만 답해 주세요.", "Responde solo OK.", "Réponds uniquement OK.", "Antworte nur mit OK.", "Responda apenas OK.", "Yalnızca OK yaz."],
    "等待模型回复…": ["Waiting for the model…", "モデルの応答待ち…", "모델 응답 대기 중…", "Esperando al modelo…", "En attente du modèle…", "Modellantwort wird erwartet…", "Aguardando o modelo…", "Model yanıtı bekleniyor…"],
    "测试成功": ["Test passed", "テスト成功", "테스트 성공", "Prueba correcta", "Test réussi", "Test erfolgreich", "Teste concluído", "Test başarılı"],
    "测试失败": ["Test failed", "テスト失敗", "테스트 실패", "Error en la prueba", "Échec du test", "Test fehlgeschlagen", "Falha no teste", "Test başarısız"],
    "模型未返回文本回复。": ["The model returned no text.", "モデルからテキスト応答がありません。", "모델이 텍스트를 반환하지 않았습니다.", "El modelo no devolvió texto.", "Le modèle n’a renvoyé aucun texte.", "Das Modell hat keinen Text zurückgegeben.", "O modelo não retornou texto.", "Model metin döndürmedi."],
    "请输入所选 Gateway Key 的完整密钥。": ["Enter the full secret for the selected key.", "選択したキーの値をすべて入力してください。", "선택한 키의 전체 값을 입력하세요.", "Introduce la clave completa seleccionada.", "Saisissez la clé sélectionnée en entier.", "Den ausgewählten Schlüssel vollständig eingeben.", "Insira a chave selecionada por completo.", "Seçili anahtarın tamamını girin."],
    "此 Gateway Key 已不可用。": ["This gateway key is no longer available.", "このゲートウェイキーは利用できません。", "이 게이트웨이 키는 더 이상 사용할 수 없습니다.", "Esta clave ya no está disponible.", "Cette clé n’est plus disponible.", "Dieser Gateway-Schlüssel ist nicht mehr verfügbar.", "Esta chave não está mais disponível.", "Bu ağ geçidi anahtarı artık kullanılamıyor."],
    "全部任务用量": ["Total task usage", "全タスクの使用量", "전체 작업 사용량", "Uso total de tareas", "Utilisation de toutes les tâches", "Nutzung aller Aufgaben", "Uso total das tarefas", "Toplam görev kullanımı"],
    "按 Gateway Key 查看请求、耗时和 Token。": ["Review requests, latency and tokens by gateway key.", "ゲートウェイキーごとのリクエスト、所要時間、トークンを確認します。", "게이트웨이 키별 요청, 소요 시간, 토큰을 확인합니다.", "Consulta solicitudes, latencia y tokens por clave.", "Consultez les requêtes, leur durée et les tokens par clé.", "Anfragen, Latenz und Token pro Gateway-Schlüssel ansehen.", "Veja solicitações, latência e tokens por chave.", "Anahtara göre istekleri, süreleri ve tokenları görün."],
    "PowerShell 调用示例": ["PowerShell example", "PowerShell の例", "PowerShell 예시", "Ejemplo de PowerShell", "Exemple PowerShell", "PowerShell-Beispiel", "Exemplo em PowerShell", "PowerShell örneği"],
  };
  const workspaceLanguageIndex = new Map(languages.slice(1).map(({ code }, index) => [code, index]));
  function translateWorkspace(source, language) {
    return Object.hasOwn(workspaceMessages, source) ? workspaceMessages[source][workspaceLanguageIndex.get(language)] : undefined;
  }

  const catalog = Object.freeze({
    ja: Object.freeze({
      "Recent calls": "最近の呼び出し", "Not signed in": "未ログイン", "Sign in to enable Online Host": "Online Host を有効にするにはログイン",
      "Codex API Console": "Codex API コンソール", "Create keys, call Codex, and track usage": "キー作成、Codex 呼び出し、使用量追跡", Connecting: "接続中", Local: "ローカル",
      "API Gateway Monitor": "API Gateway モニター", "Host enabled": "Host 有効", "Disable Host": "Host を無効化", "API Test Bench": "API テストベンチ",
      Running: "実行中", "Active connections": "アクティブ接続", "Cumulative calls": "累計呼び出し", "Success rate": "成功率", "Average latency": "平均待ち時間",
      "API call history": "API 呼び出し履歴", Monitor: "監視", Refresh: "更新", "Waiting for API calls": "API 呼び出しを待機中", Model: "モデル", Permission: "権限",
      "Latest call": "最終呼び出し", "Latest status": "最新状態", "Manage API keys": "API キーを管理", "Codex environment": "Codex 実行環境", Checking: "確認中", "Check again": "再確認",
      "Model API keys": "モデル API キー", "Advanced settings": "詳細設定", "Refresh keys": "キーを更新", "Create access key": "アクセスキーを作成", "Key name": "キー名",
      "File permissions": "ファイル権限", "Read only": "読み取り専用", "Project only": "プロジェクトのみ", Copy: "コピー", Hide: "隠す", "Created keys": "作成済みキー",
      "Codex Usage": "Codex 使用量", "Refresh statistics": "統計を更新", "Total tokens": "総 Token", "Total tasks": "総タスク", "Input tokens": "入力 Token", "Output tokens": "出力 Token",
      "What should Codex do?": "Codex に何をさせますか？", "Add images": "画像を追加", "Add files": "添付を追加", "Working directory": "作業ディレクトリ",
      "Choose folder": "フォルダーを選択", "Run status": "実行状態", "Waiting for a task": "タスク待機中", Settings: "設定", "Platform account": "プラットフォームアカウント",
      "Continue to Platform": "ブラウザーでログイン", "Sign out": "ログアウト", "Choose language": "言語を選択",
    }),
    ko: Object.freeze({
      "Recent calls": "최근 호출", "Not signed in": "로그인하지 않음", "Sign in to enable Online Host": "Online Host를 사용하려면 로그인",
      "Codex API Console": "Codex API 콘솔", "Create keys, call Codex, and track usage": "키 생성, Codex 호출 및 사용량 추적", Connecting: "연결 중", Local: "로컬",
      "API Gateway Monitor": "API Gateway 모니터", "Host enabled": "Host 켜짐", "Disable Host": "Host 끄기", "API Test Bench": "API 테스트 도구",
      Running: "실행 중", "Active connections": "활성 연결", "Cumulative calls": "누적 호출", "Success rate": "성공률", "Average latency": "평균 지연",
      "API call history": "API 호출 기록", Monitor: "모니터", Refresh: "새로고침", "Waiting for API calls": "API 호출 대기 중", Model: "모델", Permission: "권한",
      "Latest call": "마지막 호출", "Latest status": "최근 상태", "Manage API keys": "API 키 관리", "Codex environment": "Codex 실행 환경", Checking: "확인 중", "Check again": "다시 확인",
      "Model API keys": "모델 API 키", "Advanced settings": "고급 설정", "Refresh keys": "키 새로고침", "Create access key": "액세스 키 만들기", "Key name": "키 이름",
      "File permissions": "파일 권한", "Read only": "읽기 전용", "Project only": "프로젝트만", Copy: "복사", Hide: "숨기기", "Created keys": "생성된 키",
      "Codex Usage": "Codex 사용량", "Refresh statistics": "통계 새로고침", "Total tokens": "전체 Token", "Total tasks": "전체 작업", "Input tokens": "입력 Token", "Output tokens": "출력 Token",
      "What should Codex do?": "Codex가 무엇을 수행할까요?", "Add images": "이미지 추가", "Add files": "파일 추가", "Working directory": "작업 디렉터리", "Choose folder": "폴더 선택",
      "Run status": "실행 상태", "Waiting for a task": "작업 대기 중", Settings: "설정", "Platform account": "플랫폼 계정", "Continue to Platform": "브라우저로 로그인", "Sign out": "로그아웃", "Choose language": "언어 선택",
    }),
    es: Object.freeze({
      "Recent calls": "Llamadas recientes", "Not signed in": "Sin iniciar sesión", "Sign in to enable Online Host": "Inicia sesión para activar Online Host",
      "Codex API Console": "Consola de API de Codex", "Create keys, call Codex, and track usage": "Crea claves, llama a Codex y controla el uso", Connecting: "Conectando", Local: "Local",
      "API Gateway Monitor": "Monitor de API Gateway", "Host enabled": "Host activado", "Disable Host": "Desactivar Host", "API Test Bench": "Banco de pruebas API",
      Running: "En ejecución", "Active connections": "Conexiones activas", "Cumulative calls": "Llamadas acumuladas", "Success rate": "Tasa de éxito", "Average latency": "Latencia media",
      "API call history": "Historial de llamadas API", Monitor: "Supervisar", Refresh: "Actualizar", "Waiting for API calls": "Esperando llamadas API", Model: "Modelo", Permission: "Permiso",
      "Latest call": "Última llamada", "Latest status": "Estado reciente", "Manage API keys": "Gestionar claves API", "Codex environment": "Entorno de Codex", Checking: "Comprobando", "Check again": "Comprobar de nuevo",
      "Model API keys": "Claves API del modelo", "Advanced settings": "Opciones avanzadas", "Refresh keys": "Actualizar claves", "Create access key": "Crear clave de acceso", "Key name": "Nombre de clave",
      "File permissions": "Permisos de archivos", "Read only": "Solo lectura", "Project only": "Solo proyecto", Copy: "Copiar", Hide: "Ocultar", "Created keys": "Claves creadas",
      "Codex Usage": "Uso de Codex", "Refresh statistics": "Actualizar estadísticas", "Total tokens": "Tokens totales", "Total tasks": "Tareas totales", "Input tokens": "Tokens de entrada", "Output tokens": "Tokens de salida",
      "What should Codex do?": "¿Qué debe hacer Codex?", "Add images": "Añadir imágenes", "Add files": "Añadir archivos", "Working directory": "Directorio de trabajo", "Choose folder": "Elegir carpeta",
      "Run status": "Estado de ejecución", "Waiting for a task": "Esperando una tarea", Settings: "Ajustes", "Platform account": "Cuenta de plataforma", "Continue to Platform": "Entrar con el navegador", "Sign out": "Cerrar sesión", "Choose language": "Elegir idioma",
    }),
    fr: Object.freeze({
      "Recent calls": "Appels récents", "Not signed in": "Non connecté", "Sign in to enable Online Host": "Connectez-vous pour activer Online Host",
      "Codex API Console": "Console API Codex", "Create keys, call Codex, and track usage": "Créez des clés, appelez Codex et suivez l’utilisation", Connecting: "Connexion", Local: "Local",
      "API Gateway Monitor": "Moniteur API Gateway", "Host enabled": "Host activé", "Disable Host": "Désactiver le Host", "API Test Bench": "Banc de test API",
      Running: "En cours", "Active connections": "Connexions actives", "Cumulative calls": "Appels cumulés", "Success rate": "Taux de réussite", "Average latency": "Latence moyenne",
      "API call history": "Historique des appels API", Monitor: "Surveiller", Refresh: "Actualiser", "Waiting for API calls": "En attente d’appels API", Model: "Modèle", Permission: "Autorisation",
      "Latest call": "Dernier appel", "Latest status": "Dernier état", "Manage API keys": "Gérer les clés API", "Codex environment": "Environnement Codex", Checking: "Vérification", "Check again": "Vérifier à nouveau",
      "Model API keys": "Clés API du modèle", "Advanced settings": "Paramètres avancés", "Refresh keys": "Actualiser les clés", "Create access key": "Créer une clé d’accès", "Key name": "Nom de la clé",
      "File permissions": "Autorisations de fichiers", "Read only": "Lecture seule", "Project only": "Projet uniquement", Copy: "Copier", Hide: "Masquer", "Created keys": "Clés créées",
      "Codex Usage": "Utilisation de Codex", "Refresh statistics": "Actualiser les statistiques", "Total tokens": "Total des tokens", "Total tasks": "Total des tâches", "Input tokens": "Tokens d’entrée", "Output tokens": "Tokens de sortie",
      "What should Codex do?": "Que doit accomplir Codex ?", "Add images": "Ajouter des images", "Add files": "Ajouter des fichiers", "Working directory": "Dossier de travail", "Choose folder": "Choisir un dossier",
      "Run status": "État d’exécution", "Waiting for a task": "En attente d’une tâche", Settings: "Paramètres", "Platform account": "Compte plateforme", "Continue to Platform": "Se connecter avec le navigateur", "Sign out": "Se déconnecter", "Choose language": "Choisir la langue",
    }),
    de: Object.freeze({
      "Recent calls": "Letzte Aufrufe", "Not signed in": "Nicht angemeldet", "Sign in to enable Online Host": "Zum Aktivieren von Online Host anmelden",
      "Codex API Console": "Codex-API-Konsole", "Create keys, call Codex, and track usage": "Schlüssel erstellen, Codex aufrufen und Nutzung verfolgen", Connecting: "Verbindung wird hergestellt", Local: "Lokal",
      "API Gateway Monitor": "API-Gateway-Monitor", "Host enabled": "Host aktiviert", "Disable Host": "Host deaktivieren", "API Test Bench": "API-Testumgebung",
      Running: "Läuft", "Active connections": "Aktive Verbindungen", "Cumulative calls": "Aufrufe gesamt", "Success rate": "Erfolgsrate", "Average latency": "Mittlere Latenz",
      "API call history": "API-Aufrufverlauf", Monitor: "Überwachen", Refresh: "Aktualisieren", "Waiting for API calls": "Warten auf API-Aufrufe", Model: "Modell", Permission: "Berechtigung",
      "Latest call": "Letzter Aufruf", "Latest status": "Letzter Status", "Manage API keys": "API-Schlüssel verwalten", "Codex environment": "Codex-Umgebung", Checking: "Wird geprüft", "Check again": "Erneut prüfen",
      "Model API keys": "Modell-API-Schlüssel", "Advanced settings": "Erweiterte Einstellungen", "Refresh keys": "Schlüssel aktualisieren", "Create access key": "Zugriffsschlüssel erstellen", "Key name": "Schlüsselname",
      "File permissions": "Dateiberechtigungen", "Read only": "Nur Lesen", "Project only": "Nur Projekt", Copy: "Kopieren", Hide: "Ausblenden", "Created keys": "Erstellte Schlüssel",
      "Codex Usage": "Codex-Nutzung", "Refresh statistics": "Statistik aktualisieren", "Total tokens": "Token gesamt", "Total tasks": "Aufgaben gesamt", "Input tokens": "Eingabe-Token", "Output tokens": "Ausgabe-Token",
      "What should Codex do?": "Was soll Codex erledigen?", "Add images": "Bilder hinzufügen", "Add files": "Dateien hinzufügen", "Working directory": "Arbeitsverzeichnis", "Choose folder": "Ordner auswählen",
      "Run status": "Ausführungsstatus", "Waiting for a task": "Warten auf eine Aufgabe", Settings: "Einstellungen", "Platform account": "Plattformkonto", "Continue to Platform": "Im Browser anmelden", "Sign out": "Abmelden", "Choose language": "Sprache auswählen",
    }),
    pt: Object.freeze({
      "Recent calls": "Chamadas recentes", "Not signed in": "Não conectado", "Sign in to enable Online Host": "Entre para ativar o Online Host",
      "Codex API Console": "Console da API Codex", "Create keys, call Codex, and track usage": "Crie chaves, chame o Codex e acompanhe o uso", Connecting: "Conectando", Local: "Local",
      "API Gateway Monitor": "Monitor do API Gateway", "Host enabled": "Host ativado", "Disable Host": "Desativar Host", "API Test Bench": "Bancada de teste da API",
      Running: "Em execução", "Active connections": "Conexões ativas", "Cumulative calls": "Chamadas acumuladas", "Success rate": "Taxa de sucesso", "Average latency": "Latência média",
      "API call history": "Histórico de chamadas da API", Monitor: "Monitorar", Refresh: "Atualizar", "Waiting for API calls": "Aguardando chamadas da API", Model: "Modelo", Permission: "Permissão",
      "Latest call": "Última chamada", "Latest status": "Status recente", "Manage API keys": "Gerenciar chaves API", "Codex environment": "Ambiente Codex", Checking: "Verificando", "Check again": "Verificar novamente",
      "Model API keys": "Chaves API do modelo", "Advanced settings": "Configurações avançadas", "Refresh keys": "Atualizar chaves", "Create access key": "Criar chave de acesso", "Key name": "Nome da chave",
      "File permissions": "Permissões de arquivo", "Read only": "Somente leitura", "Project only": "Somente projeto", Copy: "Copiar", Hide: "Ocultar", "Created keys": "Chaves criadas",
      "Codex Usage": "Uso do Codex", "Refresh statistics": "Atualizar estatísticas", "Total tokens": "Total de tokens", "Total tasks": "Total de tarefas", "Input tokens": "Tokens de entrada", "Output tokens": "Tokens de saída",
      "What should Codex do?": "O que o Codex deve fazer?", "Add images": "Adicionar imagens", "Add files": "Adicionar arquivos", "Working directory": "Diretório de trabalho", "Choose folder": "Escolher pasta",
      "Run status": "Status da execução", "Waiting for a task": "Aguardando uma tarefa", Settings: "Configurações", "Platform account": "Conta da plataforma", "Continue to Platform": "Entrar pelo navegador", "Sign out": "Sair", "Choose language": "Escolher idioma",
    }),
    tr: Object.freeze({
      "Recent calls": "Son çağrılar", "Not signed in": "Oturum açılmadı", "Sign in to enable Online Host": "Online Host’u etkinleştirmek için giriş yapın",
      "Codex API Console": "Codex API Konsolu", "Create keys, call Codex, and track usage": "Anahtar oluşturun, Codex’i çağırın ve kullanımı izleyin", Connecting: "Bağlanıyor", Local: "Yerel",
      "API Gateway Monitor": "API Gateway izleyicisi", "Host enabled": "Host etkin", "Disable Host": "Host’u kapat", "API Test Bench": "API test tezgâhı",
      Running: "Çalışıyor", "Active connections": "Etkin bağlantılar", "Cumulative calls": "Toplam çağrı", "Success rate": "Başarı oranı", "Average latency": "Ortalama gecikme",
      "API call history": "API çağrı geçmişi", Monitor: "İzle", Refresh: "Yenile", "Waiting for API calls": "API çağrıları bekleniyor", Model: "Model", Permission: "İzin",
      "Latest call": "Son çağrı", "Latest status": "Son durum", "Manage API keys": "API anahtarlarını yönet", "Codex environment": "Codex ortamı", Checking: "Kontrol ediliyor", "Check again": "Yeniden kontrol et",
      "Model API keys": "Model API anahtarları", "Advanced settings": "Gelişmiş ayarlar", "Refresh keys": "Anahtarları yenile", "Create access key": "Erişim anahtarı oluştur", "Key name": "Anahtar adı",
      "File permissions": "Dosya izinleri", "Read only": "Salt okunur", "Project only": "Yalnızca proje", Copy: "Kopyala", Hide: "Gizle", "Created keys": "Oluşturulan anahtarlar",
      "Codex Usage": "Codex kullanımı", "Refresh statistics": "İstatistikleri yenile", "Total tokens": "Toplam Token", "Total tasks": "Toplam görev", "Input tokens": "Girdi Token", "Output tokens": "Çıktı Token",
      "What should Codex do?": "Codex ne yapsın?", "Add images": "Görsel ekle", "Add files": "Dosya ekle", "Working directory": "Çalışma dizini", "Choose folder": "Klasör seç",
      "Run status": "Çalışma durumu", "Waiting for a task": "Görev bekleniyor", Settings: "Ayarlar", "Platform account": "Platform hesabı", "Continue to Platform": "Tarayıcıyla giriş yap", "Sign out": "Çıkış yap", "Choose language": "Dil seçin",
    }),
  });
  const platformHomepageCatalog = Object.freeze({
    ja: Object.freeze({ "Platform homepage": "プラットフォームのホームページ", "Local homepage": "ローカルホームページ", "Public homepage": "公開ホームページ", "Open platform homepage": "プラットフォームのホームページを開く", "Open local homepage": "ローカルホームページを開く", "Open public homepage": "公開ホームページを開く", "Could not open the platform homepage.": "プラットフォームのホームページを開けませんでした。" }),
    ko: Object.freeze({ "Platform homepage": "플랫폼 홈페이지", "Local homepage": "로컬 홈페이지", "Public homepage": "공개 홈페이지", "Open platform homepage": "플랫폼 홈페이지 열기", "Open local homepage": "로컬 홈페이지 열기", "Open public homepage": "공개 홈페이지 열기", "Could not open the platform homepage.": "플랫폼 홈페이지를 열 수 없습니다." }),
    es: Object.freeze({ "Platform homepage": "Página principal de la plataforma", "Local homepage": "Página local", "Public homepage": "Página pública", "Open platform homepage": "Abrir la página principal de la plataforma", "Open local homepage": "Abrir la página local", "Open public homepage": "Abrir la página pública", "Could not open the platform homepage.": "No se pudo abrir la página principal de la plataforma." }),
    fr: Object.freeze({ "Platform homepage": "Page d’accueil de la plateforme", "Local homepage": "Page d’accueil locale", "Public homepage": "Page d’accueil publique", "Open platform homepage": "Ouvrir la page d’accueil de la plateforme", "Open local homepage": "Ouvrir la page locale", "Open public homepage": "Ouvrir la page publique", "Could not open the platform homepage.": "Impossible d’ouvrir la page d’accueil de la plateforme." }),
    de: Object.freeze({ "Platform homepage": "Plattform-Startseite", "Local homepage": "Lokale Startseite", "Public homepage": "Öffentliche Startseite", "Open platform homepage": "Plattform-Startseite öffnen", "Open local homepage": "Lokale Startseite öffnen", "Open public homepage": "Öffentliche Startseite öffnen", "Could not open the platform homepage.": "Die Plattform-Startseite konnte nicht geöffnet werden." }),
    pt: Object.freeze({ "Platform homepage": "Página inicial da plataforma", "Local homepage": "Página inicial local", "Public homepage": "Página inicial pública", "Open platform homepage": "Abrir a página inicial da plataforma", "Open local homepage": "Abrir a página local", "Open public homepage": "Abrir a página pública", "Could not open the platform homepage.": "Não foi possível abrir a página inicial da plataforma." }),
    tr: Object.freeze({ "Platform homepage": "Platform ana sayfası", "Local homepage": "Yerel ana sayfa", "Public homepage": "Genel ana sayfa", "Open platform homepage": "Platform ana sayfasını aç", "Open local homepage": "Yerel ana sayfayı aç", "Open public homepage": "Genel ana sayfayı aç", "Could not open the platform homepage.": "Platform ana sayfası açılamadı." }),
  });
  const completionCatalog = Object.freeze({
    es: Object.freeze({
      "API GATEWAY MONITOR": "MONITOR DE API GATEWAY", "API KEY CONTROL": "CONTROL DE CLAVES API", "Auto-scroll": "Desplazamiento automático",
      "CODEX CONFIGURATION": "CONFIGURACIÓN DE CODEX", "CREATE TASK": "CREAR TAREA", "Check Public Host": "Comprobar Host público",
      "Check online": "Comprobar conexión", "Coding Agent": "Agente de código", DELIVERABLE: "ENTREGABLE", "DEVELOPER ACCESS": "ACCESO PARA DESARROLLADORES",
      "DEVELOPER TOOL": "HERRAMIENTA DE DESARROLLO", "EVENT STREAM": "FLUJO DE EVENTOS", Email: "Correo electrónico", "Enable Host": "Activar Host",
      "Environment ready": "Entorno listo", "Failed to cancel task": "No se pudo cancelar la tarea", "Failed to change Host status.": "No se pudo cambiar el estado del Host.",
      "Go online": "Conectarse", "Hashes only": "Solo hashes", LIVE: "EN VIVO", "LIVE STATUS": "ESTADO EN VIVO", "Local Host": "Host local",
      Minimal: "Mínimo", "Model API Keys": "Claves API del modelo", "ONLINE HOST": "HOST EN LÍNEA", "PLATFORM ACCOUNT": "CUENTA DE PLATAFORMA",
      "Public Host": "Host público", "Public Host online": "Host público en línea", "Public offline": "Servicio público sin conexión", Queued: "En cola",
      "Reasoning tokens": "Tokens de razonamiento", "Reconnecting event stream": "Reconectando el flujo de eventos", Reset: "Restablecer",
      "Run log": "Registro de ejecución", SETTINGS: "AJUSTES", STREAM: "FLUJO", "USAGE DASHBOARD": "PANEL DE USO",
      "View Public Host": "Ver Host público", "Xhigh effort": "Esfuerzo máximo"
    }),
    fr: Object.freeze({ "Codex live logs": "Journaux Codex en direct", STREAM: "FLUX" }),
    de: Object.freeze({
      "API GATEWAY MONITOR": "API-GATEWAY-MONITOR", "API advanced settings": "Erweiterte API-Einstellungen", "Auto-scroll": "Automatisch scrollen",
      "Close API Test Bench": "API-Testumgebung schließen", "Close API advanced settings": "Erweiterte API-Einstellungen schließen",
      "Close task history": "Aufgabenverlauf schließen", "Codex desktop app": "Codex-Desktop-App", "Fixed API port": "Fester API-Port",
      "Local-first:": "Lokal zuerst:", "Open task history": "Aufgabenverlauf öffnen", "Service offline": "Dienst offline", "Tool call": "Werkzeugaufruf"
    }),
    pt: Object.freeze({ STREAM: "FLUXO" }),
    tr: Object.freeze({
      "API GATEWAY MONITOR": "API GATEWAY İZLEYİCİSİ", "API KEY CONTROL": "API ANAHTARI KONTROLÜ", "Auto-scroll": "Otomatik kaydırma",
      "Monitor Codex calls, connections, status, latency, and tokens from other applications, filtered by API key.": "Diğer uygulamalardan gelen Codex çağrılarını, bağlantıları, durumu, gecikmeyi ve token kullanımını API anahtarına göre izleyin.",
      "Public Host checks are available only in the desktop app.": "Public Host denetimleri yalnızca masaüstü uygulamasında kullanılabilir.",
      "Live API Gateway metrics": "Canlı API Gateway ölçümleri", "External API tasks": "Harici API görevleri", "SELECTED API": "SEÇİLİ API",
      "Requests appear here after another application uses a Gateway key.": "Başka bir uygulama Gateway anahtarı kullandığında istekler burada görünür.",
      "Aggregates calls from external applications and excludes local API Test Bench tasks.": "Harici uygulamalardan gelen çağrıları toplar ve yerel API Test Bench görevlerini hariç tutar.",
      "Multiple models": "Birden çok model", "Configured per key": "Anahtar başına yapılandırılır", "None yet": "Henüz yok", "Waiting for calls": "Çağrı bekleniyor",
      "SYSTEM READINESS": "SİSTEM HAZIRLIĞI", "Automatically checks local components and login status. The default check never calls a model or consumes tokens.": "Yerel bileşenleri ve oturum durumunu otomatik olarak denetler. Varsayılan denetim modeli çağırmaz ve token tüketmez.",
      "Bundled Codex runtime": "Paketlenmiş Codex çalışma zamanı", "USAGE DASHBOARD": "KULLANIM PANELİ", "Share online": "Çevrimiçi paylaş",
      "Cached tokens": "Önbelleğe alınmış tokenlar", "Reasoning tokens": "Akıl yürütme tokenları", "Token breakdown": "Token dağılımı",
      "CREATE TASK": "GÖREV OLUŞTUR", Cancel: "İptal", "Cancel task": "Görevi iptal et", Cancelled: "İptal edildi", Cancelling: "İptal ediliyor",
      "Check Public Host": "Genel Hostu kontrol et", "Close API Test Bench": "API Test Panelini kapat", "Codex account": "Codex hesabı",
      "Codex runtime configuration": "Codex çalışma zamanı yapılandırması", "Coding Agent": "Kodlama Agentı", "Create account": "Hesap oluştur",
      "Cumulative tokens": "Toplam token", DELIVERABLE: "TESLİM", "DEVELOPER ACCESS": "GELİŞTİRİCİ ERİŞİMİ", "DEVELOPER TOOL": "GELİŞTİRİCİ ARACI",
      Dark: "Koyu", "Deleted key": "Silinen anahtar", "Deletion time": "Silinme zamanı", "EVENT STREAM": "OLAY AKIŞI",
      "Enable Host": "Hostu etkinleştir", "Enable Online Host": "Online Hostu etkinleştir", Event: "Olay", "Free public Host": "Ücretsiz genel Host",
      LIVE: "CANLI", "LIVE REQUESTS": "CANLI İSTEKLER", "LIVE STATUS": "CANLI DURUM", Minimal: "Asgari", "Model API Keys": "Model API anahtarları",
      "ONLINE HOST": "ÇEVRİMİÇİ HOST", "Online Host": "Çevrimiçi Host", "Open Platform": "Platformu aç", "PLATFORM ACCOUNT": "PLATFORM HESABI",
      Project: "Proje", "Project workspace": "Proje çalışma alanı", "Public Host": "Genel Host", "Public Host online": "Genel Host çevrimiçi",
      Queued: "Sırada", "Reconnecting event stream": "Olay akışına yeniden bağlanılıyor", Reset: "Sıfırla", Run: "Çalıştır", STREAM: "AKIŞ",
      "Save settings": "Ayarları kaydet", "Sign in or create an account": "Oturum açın veya hesap oluşturun", "Tool call": "Araç çağrısı",
      "Tool call completed": "Araç çağrısı tamamlandı", "Turn off public Host": "Genel Hostu kapat", "Unnamed key": "Adsız anahtar",
      "View Public Host": "Genel Hostu görüntüle", "View new version": "Yeni sürümü görüntüle", "Working directory mode": "Çalışma dizini modu"
    })
  });
  const generatedCatalog = window.AGENT_GATEWAY_GENERATED_TRANSLATIONS || Object.freeze({});
  const requiredTranslations = window.AGENT_GATEWAY_REQUIRED_TRANSLATIONS || Object.freeze([]);
  const generatedPatternCatalog = window.AGENT_GATEWAY_PATTERN_TRANSLATIONS || Object.freeze({});
  const patternCompletion = Object.freeze({
    es: Object.freeze({ "Token limit {0} / {1}": "Límite de tokens {0} / {1}", "{0} days ago": "hace {0} días", "{0} logs": "{0} registros" }),
    de: Object.freeze({ "Token limit {0} / {1}": "Token-Limit {0} / {1}", "Tool call · {0}": "Werkzeugaufruf · {0}" }),
    tr: Object.freeze({
      "Accumulating since {0}": "{0} tarihinden beri birikiyor", "Checked {0}": "{0} tarihinde kontrol edildi",
      "Combined file size cannot exceed {0}.": "Toplam dosya boyutu {0} değerini aşamaz.", "Current setting: Deletes {0}": "Geçerli ayar: {0} tarihinde silinir",
      "Deletes {0}": "{0} tarihinde silinir", "Host disabled; cancelled {0} external tasks and disconnected {1} clients.": "Host devre dışı bırakıldı; {0} harici görev iptal edildi ve {1} istemcinin bağlantısı kesildi.",
      "Remove file: {0}": "Dosyayı kaldır: {0}", "Remove image: {0}": "Görseli kaldır: {0}", "Request failed (HTTP {0})": "İstek başarısız (HTTP {0})",
      "Step {0}": "Adım {0}", "Task {0} created · Project workspace": "Görev {0} oluşturuldu · Proje çalışma alanı",
      "Task {0} created · Temporary projectless workspace": "Görev {0} oluşturuldu · Geçici projesiz çalışma alanı",
      "The file is too large. Maximum per file: {0}.": "Dosya çok büyük. Dosya başına en fazla: {0}.",
      "The file limit has been reached. Maximum {0} per task.": "Dosya sınırına ulaşıldı. Görev başına en fazla {0}.",
      "The image is too large. Maximum per image: {0}.": "Görsel çok büyük. Görsel başına en fazla: {0}.",
      "The image limit has been reached. Maximum {0} per task.": "Görsel sınırına ulaşıldı. Görev başına en fazla {0}.",
      "Tool call · {0}": "Araç çağrısı · {0}", "Uploading task file {0} / {1} · {2}": "Görev dosyası yükleniyor {0} / {1} · {2}",
      "Uploading task image {0} / {1} · {2}": "Görev görseli yükleniyor {0} / {1} · {2}", "Version {0}": "Sürüm {0}", "Version {0} · {1}": "Sürüm {0} · {1}",
      "{0} active · {1} created": "{0} etkin · {1} oluşturuldu", "{0} completed": "{0} tamamlandı",
      "{0} cumulative calls · {1} tokens": "{0} toplam çağrı · {1} token", "{0} cumulative tasks": "{0} toplam görev",
      "{0} days ago": "{0} gün önce", "{0} hr ago": "{0} saat önce", "{0} keys": "{0} anahtar", "{0} logs": "{0} günlük kaydı",
      "{0} min ago": "{0} dk önce", "{0} running": "{0} çalışıyor", "{0} tasks include token data": "{0} görev token verisi içeriyor",
      "{0} · Calculating tokens": "{0} · Tokenlar hesaplanıyor", "{0} · Host disabled": "{0} · Host devre dışı",
      "{0} · {1} cumulative calls": "{0} · {1} toplam çağrı", "{0} · {1} · No project": "{0} · {1} · Proje yok", "{0} · {1} · Project": "{0} · {1} · Proje"
    })
  });
  const patternCatalog = Object.freeze(Object.fromEntries(
    Object.keys(generatedPatternCatalog).map((code) => [code, Object.freeze({ ...(generatedPatternCatalog[code] || {}), ...(patternCompletion[code] || {}) })]),
  ));
  const dynamicPatterns = Object.keys(patternCatalog.ja || {}).map((template) => {
    const groupIndexes = [];
    let source = "^";
    let cursor = 0;
    for (const match of template.matchAll(/\{(\d+)\}/g)) {
      source += template.slice(cursor, match.index).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      source += "([\\s\\S]*?)";
      groupIndexes.push(Number(match[1]));
      cursor = match.index + match[0].length;
    }
    source += template.slice(cursor).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$";
    return { template, expression: new RegExp(source), groupIndexes, literalLength: template.replace(/\{\d+\}/g, "").length };
  }).sort((left, right) => right.literalLength - left.literalLength);

  function normalize(value) {
    const code = String(value || "").toLowerCase().split(/[-_]/)[0];
    return languages.some((language) => language.code === code) ? code : null;
  }

  function locale(code) {
    return languages.find((language) => language.code === code)?.locale || "en-US";
  }

  function translate(source, code, englishFallback) {
    if (code === "zh") return source;
    if (code === "en") return englishFallback;
    return catalog[code]?.[englishFallback] || platformHomepageCatalog[code]?.[englishFallback] || completionCatalog[code]?.[englishFallback] || generatedCatalog[code]?.[englishFallback] || englishFallback;
  }

  function hasTranslation(code, english) {
    return Object.prototype.hasOwnProperty.call(catalog[code] || {}, english)
      || Object.prototype.hasOwnProperty.call(platformHomepageCatalog[code] || {}, english)
      || Object.prototype.hasOwnProperty.call(completionCatalog[code] || {}, english)
      || Object.prototype.hasOwnProperty.call(generatedCatalog[code] || {}, english);
  }

  function translateDynamic(english, code) {
    if (code === "zh" || code === "en") return english;
    for (const pattern of dynamicPatterns) {
      const match = String(english).match(pattern.expression);
      if (!match) continue;
      const values = [];
      pattern.groupIndexes.forEach((index, group) => { values[index] = match[group + 1]; });
      const target = patternCatalog[code]?.[pattern.template];
      if (!target) return null;
      return target.replace(/\{(\d+)\}/g, (_, index) => {
        const value = values[Number(index)] ?? "";
        return translate(value, code, value);
      });
    }
    return null;
  }

  window.AGENT_GATEWAY_I18N = Object.freeze({ languages, normalize, locale, translate, translateWorkspace, translateDynamic, hasTranslation, requiredTranslations });
})();
