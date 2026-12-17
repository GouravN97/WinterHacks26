import sys, json, yaml, re
class L(yaml.SafeLoader): pass
for t in ['!Ref','!Sub','!If','!Not','!Equals','!GetAtt']:
    L.add_constructor(t, lambda l, n: l.construct_sequence(n) if isinstance(n, yaml.SequenceNode) else l.construct_scalar(n))
d = yaml.load(open(sys.argv[1]), Loader=L)
body = d['Resources']['Dashboard']['Properties']['DashboardBody']
body = re.sub(r'\$\{[^}]+\}', 'X', body)
print('widgets:', len(json.loads(body)['widgets']))
