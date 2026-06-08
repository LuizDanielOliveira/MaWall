import { io } from 'socket.io-client';

const token = process.env.TOKEN;

if (!token) {
  console.error('Defina TOKEN antes de rodar.');
  process.exit(1);
}

const socket = io('http://localhost:3333/realtime', {
  auth: {
    token,
  },
});

socket.on('connect', () => {
  console.log('Socket conectado:', socket.id);
});

socket.on('realtime.connected', (payload) => {
  console.log('Realtime conectado:');
  console.dir(payload, { depth: 10 });
});

socket.onAny((event, payload) => {
  console.log('\nEVENTO:', event);
  console.dir(payload, { depth: 10 });
});

socket.on('disconnect', (reason) => {
  console.log('Socket desconectado:', reason);
});

socket.on('connect_error', (error) => {
  console.error('Erro de conexão socket:', error.message);
});
