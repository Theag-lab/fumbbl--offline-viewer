#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { FumbblViewerCertStack, FumbblViewerStack } from '../lib/stacks';

const app = new cdk.App();
const account = process.env.CDK_DEFAULT_ACCOUNT;
const zoneName = 'bb-tournament.eu';
const domainName = 'fv.bb-tournament.eu';

// CloudFront certificates must be in us-east-1.
const cert = new FumbblViewerCertStack(app, 'FumbblViewerCertStack', {
  env: { account, region: 'us-east-1' },
  crossRegionReferences: true,
  zoneName, domainName,
});

new FumbblViewerStack(app, 'FumbblViewerStack', {
  env: { account, region: process.env.CDK_DEFAULT_REGION ?? 'eu-central-1' },
  crossRegionReferences: true,
  zoneName, domainName,
  certificate: cert.certificate,
});
