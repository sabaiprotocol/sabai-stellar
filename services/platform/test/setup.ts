import 'reflect-metadata';
import { Logger } from '@nestjs/common';

// The tests cause errors on purpose. Their log lines would hide a real one.
Logger.overrideLogger(false);
