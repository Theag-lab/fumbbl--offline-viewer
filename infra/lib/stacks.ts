import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import { Construct } from 'constructs';

interface DomainProps extends cdk.StackProps { zoneName: string; domainName: string }

export class FumbblViewerCertStack extends cdk.Stack {
  readonly certificate: acm.ICertificate;
  constructor(scope: Construct, id: string, props: DomainProps) {
    super(scope, id, props);
    const zone = route53.HostedZone.fromLookup(this, 'Zone', { domainName: props.zoneName });
    this.certificate = new acm.Certificate(this, 'Certificate', {
      domainName: props.domainName,
      validation: acm.CertificateValidation.fromDns(zone),
    });
  }
}

export class FumbblViewerStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: DomainProps & { certificate: acm.ICertificate }) {
    super(scope, id, props);

    const siteBucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // /ffb-ws -> ws://fumbbl.com:22223/command. Browsers refuse ws:// from an https page and the FFB
    // server's wss port has an expired certificate, so CloudFront terminates TLS and forwards the
    // WebSocket upgrade to the plain-text FFB port (CloudFront supports WebSockets natively).
    const ffbRewrite = new cloudfront.Function(this, 'FfbWsRewrite', {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: 'Map /ffb-ws to the FFB server /command endpoint',
      code: cloudfront.FunctionCode.fromInline(`
function handler(event) {
  event.request.uri = '/command';
  return event.request;
}
`),
    });

    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: 'FUMBBL Replay viewer',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      defaultRootObject: 'index.html',
      domainNames: [props.domainName],
      certificate: props.certificate,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        compress: true,
      },
      additionalBehaviors: {
        '/ffb-ws': {
          origin: new origins.HttpOrigin('fumbbl.com', {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
            httpPort: 22223,
            readTimeout: cdk.Duration.seconds(60),
            keepaliveTimeout: cdk.Duration.seconds(60),
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          functionAssociations: [{ function: ffbRewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
        },
      },
    });

    const dist = path.join(__dirname, '..', '..', 'dist');

    // content-hashed bundles: cache forever
    const assets = new s3deploy.BucketDeployment(this, 'DeployAssets', {
      sources: [s3deploy.Source.asset(dist, { exclude: ['*', '!assets', '!assets/**'] })],
      destinationBucket: siteBucket,
      cacheControl: [s3deploy.CacheControl.maxAge(cdk.Duration.days(365)), s3deploy.CacheControl.immutable()],
      prune: false,
    });
    // index.html, service worker, manifest, icons: always revalidated so updates reach users
    const shell = new s3deploy.BucketDeployment(this, 'DeployShell', {
      sources: [s3deploy.Source.asset(dist, { exclude: ['assets', 'assets/**'] })],
      destinationBucket: siteBucket,
      cacheControl: [s3deploy.CacheControl.noCache(), s3deploy.CacheControl.mustRevalidate()],
      prune: false,
      distribution,
      distributionPaths: ['/*'],
    });
    shell.node.addDependency(assets);

    const zone = route53.HostedZone.fromLookup(this, 'Zone', { domainName: props.zoneName });
    const target = route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution));
    const recordName = props.domainName.replace(`.${props.zoneName}`, '');
    new route53.ARecord(this, 'AliasA', { zone, recordName, target });
    new route53.AaaaRecord(this, 'AliasAAAA', { zone, recordName, target });

    new cdk.CfnOutput(this, 'SiteUrl', { value: `https://${props.domainName}` });
    new cdk.CfnOutput(this, 'DistributionDomainName', { value: distribution.domainName });
  }
}
