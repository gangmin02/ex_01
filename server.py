# -*- coding: utf-8 -*-
import asyncio
import json
import random
import threading
import http.server
import socketserver
import os
import sys
import time

# 필요한 외부 라이브러리(websockets, serial)가 설치되어 있는지 검사하고, 없으면 어떻게 설치하는지 안내합니다.
try:
    import websockets
except ImportError:
    print("--------------------------------------------------")
    print("[안내] websockets 라이브러리가 설치되어 있지 않아요!")
    print("아래 명령어를 터미널(검은 창)에 복사해서 실행해 주세요:")
    print("pip install websockets")
    print("--------------------------------------------------")
    sys.exit(1)

try:
    import serial
    import serial.tools.list_ports
except ImportError:
    print("--------------------------------------------------")
    print("[안내] pyserial 라이브러리가 설치되어 있지 않아요!")
    print("아래 명령어를 터미널(검은 창)에 복사해서 실행해 주세요:")
    print("pip install pyserial")
    print("--------------------------------------------------")
    sys.exit(1)

# ==========================================
# [1. 환경 설정 변수들]
# 웹 화면을 보여주는 홈페이지 포트와, 실시간 통신을 담당하는 웹소켓 포트를 정합니다.
# ==========================================
HTTP_PORT = 8000       # 브라우저에 화면을 그려주는 홈페이지 포트 (http://localhost:8000)
WS_PORT = 8765         # 실시간으로 기침, 산소 수치를 보내주는 소켓 포트 (ws://localhost:8765)

# 아기의 현재 실시간 건강 상태를 보관하는 정보 바구니입니다.
baby_data = {
    "spo2": 98.0,      # 산소포화도 수치 (기본 정상 수치)
    "movement": 0,     # 아기 발버둥 여부 (0: 곤히 자는 중, 1: 발버둥침)
    "cough": 0         # 기침 소리 여부 (0: 기침 없음, 1: 기침함)
}

# 대시보드를 열어놓은 부모님의 모든 웹 브라우저 접속 정보들을 기억하는 주소록입니다.
connected_clients = set()

# 아두이노 장치 선로 변수입니다.
arduino_serial = None
is_simulation = True  # 아두이노가 진짜 꽂혔는지(False), 아두이노가 없어서 가짜 모드인지(True) 나타냅니다.

# ==========================================
# [2. 웹브라우저로 화면을 배달하는 정적 웹 서버]
# 브라우저 주소창에 주소를 치면 우리 컴퓨터 내의 monitor 폴더에 있는 index.html 파일을 전송해 줍니다.
# ==========================================
def run_http_server():
    # 파일들이 들어있는 monitor 폴더를 루트(기본 시작 경로)로 잡습니다.
    web_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'monitor')
    if os.path.exists(web_dir):
        os.chdir(web_dir)
    
    handler = http.server.SimpleHTTPRequestHandler
    
    # 8000번 포트를 활짝 열어서 브라우저가 다가오기를 기다립니다.
    with socketserver.TCPServer(("", HTTP_PORT), handler) as httpd:
        print(f"[웹 서버] 가동 완료! 브라우저 주소창에 다음을 입력하세요 -> http://localhost:{HTTP_PORT}/index.html")
        httpd.serve_forever()

# ==========================================
# [3. 진짜 아두이노 USB 시리얼 포트 연결 및 읽기]
# 컴퓨터의 USB 구멍(포트)에 아두이노가 연결됐는지 찾아서 선을 이어줍니다.
# ==========================================
def connect_arduino():
    global arduino_serial, is_simulation
    
    # 컴퓨터에 연결된 모든 물리 장치(COM 포트)의 리스트를 받아옵니다.
    ports = list(serial.tools.list_ports.comports())
    arduino_port = None
    
    # 기기 설명에 'Arduino', 'CH340', 'USB' 단어가 포함된 포트를 자동 탐색합니다.
    for p in ports:
        if "Arduino" in p.description or "CH340" in p.description or "USB" in p.description:
            arduino_port = p.device
            break
            
    # 알맞는 기기를 못 찾았으나 포트가 있다면 일단 첫 번째 포트를 연결 후보로 둡니다.
    if not arduino_port and ports:
        arduino_port = ports[0].device

    if arduino_port:
        try:
            # 아두이노의 표준 속도(9600)로 통신 통로를 오픈합니다.
            arduino_serial = serial.Serial(arduino_port, 9600, timeout=1)
            is_simulation = False
            print(f"[아두이노] 연결 성공! {arduino_port} 연결 통로를 사용합니다.")
        except Exception as e:
            # 사용 중이거나 연결 불량일 때 가짜 데이터 모드로 안전장치를 켭니다.
            print(f"[경고] {arduino_port} 포트 연결에 실패했습니다: {e}. 체험용 시뮬레이터로 가동합니다.")
            is_simulation = True
    else:
        # 컴퓨터에 연결된 선이 없으면 가짜 체험 모드로 구동을 개시합니다.
        print("[안내] 연결된 아두이노 장치가 없습니다. 체험용 가상 데이터로 시작합니다.")
        is_simulation = True

# 아두이노에서 실시간으로 보내오는 글자들을 감시하는 백그라운드 일꾼입니다.
def read_serial_loop():
    global baby_data
    while True:
        # 진짜 아두이노 기기가 물려 있을 때 작동합니다.
        if not is_simulation and arduino_serial and arduino_serial.is_open:
            try:
                # 아두이노가 보낸 문자열 한 줄을 끝에 줄바꿈표(\n)까지 싹 읽어옵니다.
                line = arduino_serial.readline().decode('utf-8').strip()
                if line:
                    print(f"[아두이노 데이터 수신] {line}")
                    # 읽어온 아기 건강 데이터를 분석하여 정보 바구니에 담습니다.
                    parse_sensor_data(line)
            except Exception as e:
                print(f"[통신 장애] 아두이노 수신 실패, 체험 모드로 일시 전환합니다: {e}")
                # 통신 불량 시 온습도/산소포화도 게이지를 강제로 0으로 만들어 위험 상태를 알립니다.
                baby_data["spo2"] = 0
                baby_data["movement"] = 0
                baby_data["cough"] = 0
        else:
            # 기기가 없을 때는 가짜 데이터를 매 단계 무작위로 만들어 대시보드에 보냅니다.
            generate_mock_data()
            
        # 1.5초 간격으로 계속 체크하며 대화합니다.
        time.sleep(1.5)

# 아두이노가 보내준 글자 뭉치(예: "O:98,M:0,C:0")에서 산소포화도와 기침 정보를 떼어내 정제합니다.
def parse_sensor_data(data_str):
    global baby_data
    try:
        parts = data_str.split(',')
        new_data = {}
        for part in parts:
            if 'O:' in part:
                new_data['spo2'] = float(part.replace('O:', ''))
            elif 'M:' in part:
                new_data['movement'] = int(part.replace('M:', ''))
            elif 'C:' in part:
                new_data['cough'] = int(part.replace('C:', ''))
        
        # 아두이노 오류로 잘못 들어온 값이 아니라면 정보 바구니에 정상 반영합니다.
        if 'spo2' in new_data and (0 <= new_data['spo2'] <= 100):
            baby_data['spo2'] = new_data['spo2']
        if 'movement' in new_data and new_data['movement'] in [0, 1]:
            baby_data['movement'] = new_data['movement']
        if 'cough' in new_data and new_data['cough'] in [0, 1]:
            baby_data['cough'] = new_data['cough']
            
    except Exception as e:
        print(f"[데이터 정제 오류] 들어온 문자열 형식이 올바르지 않습니다: {e}")

# 가상 아기 시뮬레이터 시나리오 (아두이노 기기가 없을 때 가짜 위험을 순서대로 테스트)
mock_step = 0
def generate_mock_data():
    global baby_data, mock_step
    mock_step += 1
    
    # 5단계의 상황을 무한히 돌며 브라우저로 쏴줍니다.
    if mock_step % 5 == 1:
        # [상태 1] 아기가 곤히 잠든 아주 건강한 상태 (정상)
        baby_data["spo2"] = 99.0
        baby_data["movement"] = 0
        baby_data["cough"] = 0
    elif mock_step % 5 == 2:
        # [상태 2] 아기가 기침을 콜록거리는 상황 감지! (경고 알람 작동)
        baby_data["spo2"] = 97.0
        baby_data["movement"] = 0
        baby_data["cough"] = 1
    elif mock_step % 5 == 3:
        # [상태 3] 기침이 멈추고 다시 안정된 상태 (경보 자동 해제)
        baby_data["spo2"] = 98.0
        baby_data["movement"] = 0
        baby_data["cough"] = 0
    elif mock_step % 5 == 4:
        # [상태 4] 아기 산소포화도가 93%로 뚝 떨어진 긴급 상황! (대사이렌 작동)
        baby_data["spo2"] = 93.0
        baby_data["movement"] = 0
        baby_data["cough"] = 0
    else:
        # [상태 5] 아기가 갑자기 발버둥을 치는 심각한 거동 포착 (경고 알람 작동)
        baby_data["spo2"] = 97.5
        baby_data["movement"] = 1
        baby_data["cough"] = 0

# ==========================================
# [4. 실시간 웹소켓 브로드캐스팅 및 브라우저 제어]
# 웹 브라우저들이 들어오면 주소록에 적어두고, 아기 상태를 동시에 쏴줍니다.
# ==========================================
async def register(websocket):
    # 연결된 브라우저를 주소록에 넣습니다.
    connected_clients.add(websocket)
    print(f"[웹소켓] 새로운 웹 브라우저가 들어왔습니다. (접속 중인 부모님 기기: {len(connected_clients)}대)")
    try:
        # 브라우저가 화면을 닫고 접속을 해제하기 전까지 이 채널을 활짝 열어둡니다.
        async for message in websocket:
            print(f"[수신한 브라우저 명령] 브라우저 -> 파이썬: {message}")
            handle_client_command(message)
    except websockets.exceptions.ConnectionClosed:
        pass
    finally:
        # 브라우저가 연결을 닫고 떠나면 주소록에서 안전하게 삭제합니다.
        connected_clients.remove(websocket)
        print(f"[웹소켓] 브라우저가 종료되었습니다. (접속 중인 부모님 기기: {len(connected_clients)}대)")

# 브라우저 대시보드 화면에서 LED 끄고 켜는 명령 등을 내렸을 때 처리하는 기계실입니다.
def handle_client_command(command_str):
    global arduino_serial, is_simulation
    cmd = command_str.strip()
    
    # 만약 사용자가 체험용 시뮬레이션 모드를 켜거나 끄라는 신호를 보냈다면 토글해 줍니다.
    if cmd == 'TOGGLE_SIMULATION':
        is_simulation = not is_simulation
        print(f"[시뮬레이터 전환] 가짜 체험 모드가 {'켜졌습니다' if is_simulation else '꺼졌습니다'}.")
        return

    # 진짜 아두이노 기기가 연결되어 있으면 그 기기에게 명령을 전송해 작동시킵니다.
    if not is_simulation and arduino_serial and arduino_serial.is_open:
        try:
            # 아두이노로 원격 문자 신호를 쏩니다.
            arduino_serial.write(command_str.encode('utf-8'))
            print(f"[아두이노 전송 성공] -> {cmd}")
        except Exception as e:
            print(f"[오류] 아두이노에 명령 전송 실패: {e}")
    else:
        print(f"[체험 모드 안내] 현재 가상 체험 중이므로 아두이노에 보내지 않고 가짜 확인만 거칩니다 -> {cmd}")


# 접속한 모든 부모님 브라우저에 1초마다 아기 건강 정보를 보내는 전송 루프입니다.
async def broadcast_data_loop():
    while True:
        if connected_clients:
            # 아기 건강 정보를 텍스트(JSON)로 알기 쉽게 압축 포장합니다.
            message = json.dumps({
                "type": "baby_status",
                "is_simulation": is_simulation,
                "data": baby_data
            })
            # 주소록에 있는 모든 연결선에 실시간 편지(메시지)를 일괄 배달합니다.
            await asyncio.gather(
                *[client.send(message) for client in connected_clients],
                return_exceptions=True
            )
        # 1초 간격으로 쉬며 계속 배송을 반복합니다.
        await asyncio.sleep(1)

# ==========================================
# [5. 메인 함수 및 서버 통합 가동장치]
# ==========================================
async def main():
    # 1. 아두이노 연결 장치를 켭니다.
    connect_arduino()
    
    # 2. 아두이노 수신 일꾼을 백그라운드 스레드로 띄워 줍니다.
    threading.Thread(target=read_serial_loop, daemon=True).start()
    
    # 3. HTML 파일을 제공해줄 정적 웹서버도 백그라운드 스레드로 띄웁니다.
    threading.Thread(target=run_http_server, daemon=True).start()
    
    # 4. 실시간 웹소켓 무선 통신 서버를 8765번 포트에서 가동합니다.
    print(f"[웹소켓 서버] 8765번 포트에서 부모님 대시보드 연결을 대기하는 중...")
    async with websockets.serve(register, "0.0.0.0", WS_PORT):
        # 5. 소켓 브로드캐스팅 배송 루프도 웹소켓 엔진 위에서 함께 영구 구동합니다.
        await broadcast_data_loop()

if __name__ == "__main__":
    try:
        # 비동기 시스템의 심장(이벤트 루프)을 켭니다.
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\n[안내] 사용자가 강제로 종료하여 파이썬 웹소켓 서버를 안전하게 종료합니다.")
