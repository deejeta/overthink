# Minimal OpenAI-compatible chat server that plays a fixed script of tool calls,
# for testing OpenCode plugins without a real model. Logs each request's shape.
# Usage: python3 -I fake_model.py PORT REQUEST_LOG [SCRIPT.json]
import json, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
LOG = sys.argv[2]
SCRIPT = [
    ('write', {'path': 'hello.js', 'content': 'const x = {\n'}),
    ('shell', {'command': 'echo hi'}),
    ('read', {'path': 'node_modules/fake/index.js'}),
]
if len(sys.argv) > 3:
    SCRIPT = [tuple(x) for x in json.load(open(sys.argv[3]))]
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        body = json.dumps({'data': [{'id': 'fake-model', 'object': 'model'}]}).encode()
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(body)
    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
        msgs = req.get('messages', [])
        n_tool = sum(1 for m in msgs if m.get('role') == 'tool')
        tools = [t.get('function', {}).get('name') for t in req.get('tools', [])]
        with open(LOG, 'a') as f:
            f.write(json.dumps({'path': self.path, 'stream': req.get('stream'), 'n_msgs': len(msgs), 'n_tool': n_tool, 'tools': tools[:30],
                                'last_tool_result': (msgs[-1].get('content') if msgs and msgs[-1].get('role') == 'tool' else None)}) + '\n')
        if tools and n_tool < len(SCRIPT):
            name, args = SCRIPT[n_tool]
            delta = {'role': 'assistant', 'tool_calls': [{'index': 0, 'id': f'call_{n_tool}', 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(args)}}]}
            finish = 'tool_calls'
        else:
            delta = {'role': 'assistant', 'content': 'done' if tools else 'Spike title'}
            finish = 'stop'
        if req.get('stream'):
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            base = {'id': 'x', 'object': 'chat.completion.chunk', 'created': int(time.time()), 'model': 'fake-model'}
            for chunk in ({**base, 'choices': [{'index': 0, 'delta': delta, 'finish_reason': None}]},
                          {**base, 'choices': [{'index': 0, 'delta': {}, 'finish_reason': finish}], 'usage': {'prompt_tokens': 10, 'completion_tokens': 5, 'total_tokens': 15}}):
                self.wfile.write(b'data: ' + json.dumps(chunk).encode() + b'\n\n')
            self.wfile.write(b'data: [DONE]\n\n'); self.wfile.flush()
        else:
            msg = {'role': 'assistant', 'content': delta.get('content'), 'tool_calls': delta.get('tool_calls')}
            body = json.dumps({'id': 'x', 'object': 'chat.completion', 'created': int(time.time()), 'model': 'fake-model',
                               'choices': [{'index': 0, 'message': msg, 'finish_reason': finish}], 'usage': {'prompt_tokens': 10, 'completion_tokens': 5, 'total_tokens': 15}}).encode()
            self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(body)
ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()
