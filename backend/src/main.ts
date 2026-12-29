import { createApp } from './app';

async function main() {
  const host = process.env.HOST ?? '127.0.0.1';
  const port = Number(process.env.PORT ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const app = await createApp();
  app.enableShutdownHooks();
  try {
    await app.listen(port, host);
    console.log(`榕下牌局服务已启动 http://${host}:${port}`);
  } catch (error) {
    await app.close();
    throw error;
  }
}

main().catch((error) => {
  const detail = error?.code === 'EADDRINUSE' ? '端口已被占用' :
    !process.env.DATABASE_URL ? '请设置 DATABASE_URL' : '请检查 PostgreSQL 连接、建表权限和监听地址';
  console.error('启动失败，' + detail);
  process.exitCode = 1;
});
