// Stands in for S3 in local tests: keeps what's PUT in memory and serves it, over https (emails show https pictures only).
//   node s3-stub.mjs <port> <folder for its certificate>
// Backend: S3_ENDPOINT=https://127.0.0.1:<port> NODE_EXTRA_CA_CERTS=<folder>/s3-cert.pem S3_BUCKET_NAME=scratch AWS_REGION=us-east-1
import { execFileSync } from 'child_process';
import fs from 'fs';
import https from 'https';
const [port, dir] = process.argv.slice(2);
const [key, cert] = [`${dir}/s3-key.pem`, `${dir}/s3-cert.pem`];
if (!fs.existsSync(cert)) execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', cert], { stdio: 'ignore' });
const files = new Map();
https
	.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
		const at = req.url.split('?')[0];
		if (req.method === 'PUT') {
			const parts = [];
			req.on('data', c => parts.push(c)).on('end', () => {
				files.set(at, { type: req.headers['content-type'], body: Buffer.concat(parts) });
				res.writeHead(200, { etag: '"x"' }).end();
			});
			return;
		}
		const f = files.get(at);
		if (!f) return res.writeHead(404).end();
		res.writeHead(200, { 'content-type': f.type, 'content-length': f.body.length, 'access-control-allow-origin': '*' }).end(f.body);
	})
	.listen(Number(port), '127.0.0.1');
