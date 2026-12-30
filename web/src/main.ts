import { readDeployment } from './config.ts';
import config from './deployment.testnet.json';
import { startApp } from './app.ts';
startApp(readDeployment(config));
