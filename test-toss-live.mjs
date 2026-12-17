import { getTossAccessToken } from './toss.mjs';

const code = '005930';
const topic = 'trade:kr:' + code;
const token = await getTossAccessToken();

const socket = new WebSocket('wss://openapi-ws.tossinvest.com/ws/v1', {
    headers: { Authorization: 'Bearer ' + token},
});

let subscribed = false;

const timeout = setTimeout(() => {
    if(subscribed) {
        console.log('구독은 승인됐어요. 20초 동안 새 체결이 없었습니다.');
    } else {
        console.log('20초 안에 구독 승인 응답이 오지 않았습니다.');
    }
    socket.close();
}, 20000);

socket.addEventListener('open', () => {
    console.log('토스 WebSocket 연결 성공');
    socket.send(JSON.stringify([{ type: 'trade:kr', codes: [code] }]));
});

socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);

    if (message.type === 'subscriptions') {
        subscribed = message.subscribed.includes(topic);

        if (subscribed) {
            console.log('삼성전자 실시간 구독 성공');
        }else {
            console.log('구독 거절', message.rejected);
            socket.close();
        }
    }

    if (message.type === 'message' && message.topic === topic) {
        console.log('체결가', message.data.price, '체결 시작', message.data.timestamp);
        socket.close();
    }
});

socket.addEventListener('error',() => {
    console.error('토스 WebSocket 연결 중 오류가 발생했습니다.');
});

socket.addEventListener('close', () => {
    clearTimeout(timeout);
});