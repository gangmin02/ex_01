// ==========================================
// [1. 화면 요소(HTML 태그)들을 이름표(ID)로 연결해두기]
// 자바스크립트가 화면의 글씨를 바꾸거나 버튼을 작동시킬 수 있도록 가져옵니다.
// ==========================================
const connectBtn = document.getElementById('connectBtn');
const connectBtnText = document.getElementById('connectBtnText');
const demoBtn = document.getElementById('demoBtn');
const demoBtnText = document.getElementById('demoBtnText');
const requestPermissionBtn = document.getElementById('requestPermissionBtn');
const muteBtn = document.getElementById('muteBtn');
const muteBtnText = document.getElementById('muteBtnText');
const statusLamp = document.getElementById('statusLamp');
const statusText = document.getElementById('statusText');
const alertBox = document.getElementById('alertBox');
const spo2Value = document.getElementById('spo2Value');
const spo2Bar = document.getElementById('spo2Bar');
const movementState = document.getElementById('movementState');
const coughState = document.getElementById('coughState');
const alertLogList = document.getElementById('alertLogList');
const emergencyOverlay = document.getElementById('emergencyOverlay');
const emergencyMessage = document.getElementById('emergencyMessage');

// ==========================================
// [2. 웹소켓 통신에 필요한 변수들]
// 파이썬 백엔드 서버와 실시간으로 이야기하기 위해 웹소켓 연결 다리를 둡니다.
// ==========================================
const webSocketUrl = 'ws://localhost:8765'; // 파이썬 웹소켓 서버가 8765 포트에서 열립니다.
let webSocket = null;

// ==========================================
// [3. 오디오 합성 장치 설정 (Web Audio API)]
// 아기가 아플 때 스마트폰에서 "삐- 삐- 삐-" 하는 물리적인 부저 사이렌 소리를 직접 만드는 발전기입니다.
// ==========================================
let audioCtx = null;
let alarmOscillator = null;
let alarmGain = null;
let isAlarmPlaying = false;
let isMuted = false;

// 부모님이 알람 발생 사실을 잊지 않게 너무 자주 알림이 스팸처럼 가지 않도록 5초간 쿨타임을 둡니다.
let lastNotificationTime = 0;

// 사용자가 화면을 터치해서 오디오 발전기를 깨울 수 있도록 하는 시동 장치 함수입니다.
function initAudio() {
    if (!audioCtx) {
        // 브라우저의 소리 발전소 컴퓨터를 켭니다.
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
}

// "삐- 삐- 삐-" 사이렌 소리를 실시간으로 연주하는 함수입니다.
function startAlarmSound() {
    // 만약 음소거 모드가 켜져 있거나 이미 소리가 나는 중이면 다시 켜지 않습니다.
    if (isMuted || isAlarmPlaying) return;
    
    initAudio();
    isAlarmPlaying = true;

    // 1. 소리의 볼륨 조절기를 만듭니다.
    alarmGain = audioCtx.createGain();
    alarmGain.gain.setValueAtTime(0.3, audioCtx.currentTime); // 적당히 큰 크기로 설정합니다.
    alarmGain.connect(audioCtx.destination);

    // 2. 소리를 내는 주파수 진동기를 만듭니다.
    alarmOscillator = audioCtx.createOscillator();
    alarmOscillator.type = 'sawtooth'; // 앵앵거리는 강력한 톱니파 사이렌 소리 모양입니다.
    alarmOscillator.frequency.setValueAtTime(880, audioCtx.currentTime); // 높은 음(880Hz)으로 세팅합니다.
    alarmOscillator.connect(alarmGain);
    
    // 3. 소리 연주를 시작합니다.
    alarmOscillator.start();

    // 4. 소리가 일정 간격으로 "삐- 삐-" 하고 끊어져서 울리도록 비동기 효과를 줍니다.
    let highPitch = true;
    alarmOscillator.timerId = setInterval(() => {
        if (alarmOscillator) {
            // 소리 높낮이를 880Hz와 440Hz 사이로 계속 왔다 갔다 바꾸어 사이렌처럼 만듭니다.
            highPitch = !highPitch;
            alarmOscillator.frequency.setValueAtTime(highPitch ? 880 : 440, audioCtx.currentTime);
            // 0.25초마다 소리를 키웠다 줄였다 해서 깜빡이 효과를 냅니다.
            alarmGain.gain.setValueAtTime(highPitch ? 0.3 : 0.05, audioCtx.currentTime);
        }
    }, 250);
}

// 시끄러운 알람 소리를 뚝 멈추게 하는 함수입니다.
function stopAlarmSound() {
    isAlarmPlaying = false;
    
    // 주파수 진동기 타이머를 지우고 작동을 멈춥니다.
    if (alarmOscillator) {
        clearInterval(alarmOscillator.timerId);
        try {
            alarmOscillator.stop();
        } catch (e) {}
        alarmOscillator.disconnect();
        alarmOscillator = null;
    }
    
    // 볼륨 조절기도 끊어줍니다.
    if (alarmGain) {
        alarmGain.disconnect();
        alarmGain = null;
    }
}

// ==========================================
// [4. 부모님 휴대폰 화면 밖으로 보내는 시스템 푸시 알림 (Web Notification)]
// 화면을 안 보고 있어도 상단 바에 알림창이 팝업으로 나타나게 합니다.
// ==========================================

// 부모님에게 "알림을 보내도 될까요?"라고 허락(권한)을 받는 버튼 기능입니다.
function requestNotificationPermission() {
    initAudio(); // 클릭했을 때 겸사겸사 소리 재생 장치도 활성화해 둡니다.
    
    if (!('Notification' in window)) {
        alert('이 브라우저는 스마트폰 푸시 알림 기능을 지원하지 않아요.');
        return;
    }

    Notification.requestPermission().then(permission => {
        if (permission === 'granted') {
            // 허락을 받으면 고맙다는 의미로 가벼운 테스트 알림을 즉시 쏩니다.
            new Notification('👶 아기 안심 알림이', {
                body: '이제 아기가 위험할 때 부모님 폰으로 즉시 알림이 발송됩니다!',
                icon: 'https://images.unsplash.com/photo-1519681393784-d120267933ba?w=80&h=80&fit=crop'
            });
            requestPermissionBtn.style.display = 'none'; // 허가받았으니 권한 요청 버튼은 숨깁니다.
        } else {
            alert('알림 권한이 거절되면 아기가 기침하거나 아플 때 푸시 알림을 받을 수 없어요.');
        }
    });
}

// 진짜로 폰 상단 바에 긴급 팝업 알림을 쏴주는 함수입니다.
function sendPushNotification(title, message) {
    const currentTime = Date.now();
    // 권한을 얻은 상태이고, 마지막으로 알림을 보낸 지 5초가 지났을 때만 새로 알림을 발송합니다.
    if (Notification.permission === 'granted' && (currentTime - lastNotificationTime > 5000)) {
        lastNotificationTime = currentTime;
        new Notification(title, {
            body: message,
            requireInteraction: true // 부모가 손가락으로 탭하여 끌 때까지 폰 화면에 알림이 계속 남아있게 합니다.
        });
    }
}

// ==========================================
// [5. 위험 기록 일지(로그)에 내용 적어넣기]
// 언제 아기가 아팠는지 발생 시간과 원인을 기록판에 한 줄씩 추가합니다.
// ==========================================
function addAlertLog(reason) {
    // 안내글(기록이 여기에 보입니다)이 있으면 먼저 제거합니다.
    const placeholder = alertLogList.querySelector('.log_placeholder');
    if (placeholder) {
        placeholder.remove();
    }

    // 현재 시간을 시분초 모양으로 예쁘게 빚어냅니다.
    const now = new Date();
    const timeString = now.toLocaleTimeString('ko-KR', { hour12: false });

    // 새로운 줄(<li class="log_item">)을 만듭니다.
    const logItem = document.createElement('li');
    logItem.classList.add('log_item');
    logItem.innerHTML = `<span>🚨 ${reason}</span> <span>${timeString}</span>`;

    // 기록판 맨 위에 최신 순으로 꽂아 넣습니다.
    alertLogList.insertBefore(logItem, alertLogList.firstChild);

    // 기록이 30개가 넘어가면 맨 뒤의 너무 오래된 일지는 지워서 깔끔하게 유지합니다.
    if (alertLogList.children.length > 30) {
        alertLogList.removeChild(alertLogList.lastChild);
    }
}

// ==========================================
// [6. 파이썬이 보내준 가공된 아기 정보 분석 및 화면 갱신]
// 파이썬 백엔드에서 받은 아기 데이터(산소포화도, 기침, 발버둥)를 화면에 그리고 판단합니다.
// ==========================================
function parseAndShowData(baby) {
    const spo2 = baby.spo2;       // 산소포화도 수치
    const movement = baby.movement;   // 발버둥 (0: 평온, 1: 발버둥)
    const cough = baby.cough;      // 기침 (0: 없음, 1: 기침함)

    // ------------------------------------------
    // A. 산소포화도(SpO2) 화면 그리기
    // ------------------------------------------
    if (spo2 !== null && !isNaN(spo2)) {
        spo2Value.textContent = Math.round(spo2);
        spo2Bar.style.width = spo2 + '%';

        if (spo2 <= 95) {
            // 산소포화도가 95% 이하인 비상 상황! 막대를 빨갛게 바꿉니다.
            spo2Bar.classList.add('danger');
        } else {
            spo2Bar.classList.remove('danger');
        }
    }

    // ------------------------------------------
    // B. 아기 발버둥 상태 그리기
    // ------------------------------------------
    if (movement !== null && !isNaN(movement)) {
        movementState.classList.remove('safe', 'danger');
        if (movement === 1) {
            movementState.textContent = '⚠️ 발버둥 침!';
            movementState.classList.add('danger');
        } else {
            movementState.textContent = '평온함 (자는 중)';
            movementState.classList.add('safe');
        }
    }

    // ------------------------------------------
    // C. 아기 기침 상태 그리기
    // ------------------------------------------
    if (cough !== null && !isNaN(cough)) {
        coughState.classList.remove('safe', 'danger');
        if (cough === 1) {
            coughState.textContent = '⚠️ 기침 감지!';
            coughState.classList.add('danger');
        } else {
            coughState.textContent = '정상 (기침 없음)';
            coughState.classList.add('safe');
        }
    }

    // ------------------------------------------
    // D. 비상 경보 판별 및 가동!
    // 산소포화도가 96% 이하로 하락했거나, 발버둥치거나, 기침을 할 때 비상을 작동시킵니다.
    // ------------------------------------------
    const isSpo2Danger = (spo2 !== null && spo2 <= 95);
    const isMovementDanger = (movement === 1);
    const isCoughDanger = (cough === 1);

    if (isSpo2Danger || isMovementDanger || isCoughDanger) {
        let dangerReason = '';
        if (isSpo2Danger) dangerReason += `산소 하락(${Math.round(spo2)}%) `;
        if (isMovementDanger) dangerReason += '아기 발버둥 ';
        if (isCoughDanger) dangerReason += '기침 감지 ';

        // 1. 화면 전체 빨간색 경보 점멸 오버레이를 켭니다.
        emergencyOverlay.classList.remove('hidden');
        emergencyMessage.innerHTML = `아기의 건강이 위험해요!<br><strong>사유: ${dangerReason}</strong><br>즉시 아기 방으로 가보세요!`;

        // 2. 고주파 부저 사이렌 소리를 울립니다.
        startAlarmSound();

        // 3. 브라우저 외부 푸시 알림을 쏩니다.
        sendPushNotification('🚨 [아기 비상 알람 발생]', `원인: ${dangerReason} 상태를 즉시 확인해 주세요!`);

        // 4. 알림 일지(로그)에 해당 내용을 적어 둡니다.
        addAlertLog(dangerReason);
    } else {
        // 아기가 다시 안전하게 되돌아오면 경보 오버레이를 닫고 소리도 끕니다.
        dismissEmergency();
    }
}

// 모든 비상 상황이 해제되어 평화로운 대시보드로 돌아갈 때 쓰는 청소기 함수입니다.
function dismissEmergency() {
    emergencyOverlay.classList.add('hidden');
    stopAlarmSound();
}

// ==========================================
// [7. 파이썬 웹소켓 서버 연결 제어 기능]
// 버튼을 누르면 파이썬 백엔드(WebSocket)와 연결을 맺고 실시간 정보를 받기 시작합니다.
// ==========================================
function toggleServerConnection() {
    initAudio(); // 클릭할 때 소리 재생을 위한 권한 통로를 미리 열어둡니다.

    // 이미 소켓이 연결되어 있는 경우에는 닫아줍니다.
    if (webSocket && (webSocket.readyState === WebSocket.OPEN || webSocket.readyState === WebSocket.CONNECTING)) {
        webSocket.close();
        return;
    }

    try {
        updateConnectionStatus('searching');
        showError(null);

        // 1. 파이썬 서버 주소로 웹소켓 접속을 요청합니다.
        webSocket = new WebSocket(webSocketUrl);

        // 2. 서버 연결 성공 시 처리
        webSocket.onopen = () => {
            updateConnectionStatus('connected');
            showError(null);
        };

        // 3. 서버로부터 새로운 센서 데이터를 받았을 때 처리
        webSocket.onmessage = (event) => {
            const payload = JSON.parse(event.data);
            if (payload.type === 'baby_status') {
                // 파이썬 백엔드가 시뮬레이터 구동 여부를 브로드캐스트하므로, 버튼 디자인을 이에 동기화합니다.
                updateDemoButtonState(payload.is_simulation);
                
                // 가공된 아기 건강 정보 객체를 전달하여 화면에 그립니다.
                parseAndShowData(payload.data);
            }
        };

        // 4. 서버 연결이 닫혔거나 종료되었을 때 처리
        webSocket.onclose = () => {
            updateConnectionStatus('disconnected');
            showError('파이썬 서버와의 연결이 닫혔어요.');
            stopAlarmSound();
            webSocket = null;
        };

        // 5. 서버와 통신 도중에 에러가 터졌을 때 처리
        webSocket.onerror = (error) => {
            console.error('웹소켓 통신 에러:', error);
            updateConnectionStatus('disconnected');
            showError('파이썬 백엔드 서버에 연결하지 못했어요. 서버를 먼저 가동해 주세요!');
            stopAlarmSound();
            webSocket = null;
        };

    } catch (error) {
        console.error('서버 연결 시도 오류:', error);
        updateConnectionStatus('disconnected');
    }
}

// 연결 상태에 따라 신호등 램프의 불빛과 상태 문구를 바꾸어 줍니다.
function updateConnectionStatus(state) {
    statusLamp.classList.remove('connected', 'searching');
    
    if (state === 'connected') {
        statusLamp.classList.add('connected');
        statusText.textContent = '파이썬 서버 연결됨';
        connectBtnText.textContent = '서버 연결 끊기';
    } else if (state === 'searching') {
        statusLamp.classList.add('searching');
        statusText.textContent = '서버 연결 요청 중...';
    } else {
        statusText.textContent = '서버 연결 대기 중...';
        connectBtnText.textContent = '파이썬 서버 연결하기';
        updateDemoButtonState(false); // 연결이 없으면 시뮬레이션 상태 표시도 꺼줍니다.
    }
}

// 에러가 났을 때 화면에 빨간색 경고 딱지를 붙여 알립니다.
function showError(message) {
    if (message) {
        alertBox.textContent = '⚠️ ' + message;
        alertBox.classList.remove('hidden');
    } else {
        alertBox.classList.add('hidden');
    }
}

// ==========================================
// [8. 체험용 가상 데이터 시뮬레이터 제어]
// 이 버튼을 클릭하면 파이썬 서버에 시뮬레이션을 토글하라는 웹소켓 텍스트 신호를 전송합니다.
// ==========================================
function toggleDemoSimulation() {
    initAudio();
    if (webSocket && webSocket.readyState === WebSocket.OPEN) {
        // 파이썬 서버가 명령을 처리할 수 있게 문자 신호를 쏩니다.
        webSocket.send('TOGGLE_SIMULATION');
    } else {
        showError('먼저 화면 상단의 [파이썬 서버 연결하기] 버튼을 눌러 서버에 연결해 주세요!');
    }
}

// 파이썬 서버가 보내온 시뮬레이션 활성화 신호에 맞추어 화면 버튼 디자인을 갱신합니다.
function updateDemoButtonState(isSimulationActive) {
    if (isSimulationActive) {
        demoBtn.classList.add('demo_active');
        demoBtnText.textContent = '체험용 시뮬레이터 끄기';
    } else {
        demoBtn.classList.remove('demo_active');
        demoBtnText.textContent = '체험용 시뮬레이터 켜기';
    }
}

// ==========================================
// [9. 긴급 사이렌 음소거(끄기) 처리]
// 경보음이 너무 시끄러울 때 볼륨을 0으로 뚝 잘라줍니다.
// ==========================================
function toggleMute() {
    initAudio();
    isMuted = !isMuted;
    
    if (isMuted) {
        stopAlarmSound();
        muteBtn.classList.add('mute_active');
        muteBtnText.textContent = '사이렌 음소거 켜짐';
    } else {
        muteBtn.classList.remove('mute_active');
        muteBtnText.textContent = '사이렌 음소거';
        // 음소거를 풀었을 때 만약 아직도 위험 상태라면 다시 소리를 울립니다.
        if (!emergencyOverlay.classList.contains('hidden')) {
            startAlarmSound();
        }
    }
}

// ==========================================
// [10. 마우스 클릭 감지 장치 연결 등록]
// 부모님이 화면의 버튼을 눌렀을 때 해당 작동 코드들이 실행되도록 이어 줍니다.
// ==========================================
connectBtn.addEventListener('click', toggleServerConnection);
demoBtn.addEventListener('click', toggleDemoSimulation);
requestPermissionBtn.addEventListener('click', requestNotificationPermission);
muteBtn.addEventListener('click', toggleMute);

// 화면 전체에 빨간 비상 경보창이 떴을 때, 그 경고창 화면을 아무 데나 터치하면 시끄러운 사이렌 소리가 즉시 꺼집니다.
emergencyOverlay.addEventListener('click', () => {
    toggleMute();
});

// 브라우저가 실행될 때 컴퓨터에 이미 알림 권한을 받아두었는지 확인해 보고 버튼을 처리합니다.
if ('Notification' in window && Notification.permission === 'granted') {
    requestPermissionBtn.style.display = 'none'; // 이미 권한이 있으면 허용요청 버튼을 감춥니다.
}
