import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';

@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Worker');
  private keepAlive?: NodeJS.Timeout;

  onApplicationBootstrap(): void {
    // La coda (pg-boss) arriverà con il database: per ora il worker resta solo in vita.
    this.keepAlive = setInterval(() => undefined, 60_000);
    this.logger.log('Worker avviato: nessuna coda collegata');
  }

  onApplicationShutdown(signal?: string): void {
    clearInterval(this.keepAlive);
    this.logger.log(`Worker fermato (${signal ?? 'chiusura'})`);
  }
}
