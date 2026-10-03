/**
 * AS SENHAS MAIS USADAS — a lista longa que so o servidor confere (onda R1,
 * 02/10/2026, achado X7).
 *
 * O dono quer senha FACIL (5 caracteres, sem composicao). Senha facil e
 * aceitavel; senha que TODO MUNDO usa nao e: com o telefone como login, quem
 * tenta "123456", "senha123" e "flamengo" no numero de outra pessoa entra na
 * conta dela em tres tentativas (endereco de casa e pontos do Clube junto). O
 * teto de 10 tentativas por hora por telefone e o captcha seguram a forca
 * bruta; esta lista segura o chute.
 *
 * DE ONDE VEM. Curada a mao a partir das listas publicas mais citadas de senhas
 * vazadas (as globais de sempre) e do que se ve em vazamentos brasileiros:
 * times, fe, familia, carinho, nomes comuns, teclado e os padroes de digitos
 * que o brasileiro usa ("102030", "147258369"). Por cima da base, as variacoes
 * que essas mesmas palavras ganham na pratica ("flamengo123", "senha2026",
 * "brasil!"). Nada aqui e segredo e nada aqui identifica ninguem.
 *
 * FORMA. Toda entrada ja esta na forma comparavel de
 * `customerPasswordComparable` (`@restaurant-os/contracts`): NFKC, minusculas,
 * sem espaco/ponto/hifen/sublinhado, e com 5 caracteres ou mais (abaixo disso a
 * fronteira ja recusa). O spec prende as duas coisas e o tamanho minimo.
 *
 * A lista CURTA (`CUSTOMER_PASSWORD_TOP_COMMON`, no pacote de contratos) e
 * um subconjunto desta: a loja confere a curta no campo, o servidor confere as
 * duas no envio.
 */

/** Senhas que aparecem no topo das listas publicas, globais e brasileiras. */
const BASE = `
123456 password 12345678 qwerty 123456789 12345 1234567 dragon 123123
baseball abc123 football monkey letmein 696969 shadow master 666666
qwertyuiop 123321 mustang 1234567890 michael 654321 superman 1qaz2wsx
7777777 121212 000000 qazwsx 123qwe killer trustno1 jordan jennifer zxcvbnm
asdfgh hunter buster soccer harley batman andrew tigger sunshine iloveyou
charlie robert thomas hockey ranger daniel starwars klaster 112233 george
computer michelle jessica pepper zxcvbn 555555 11111111 131313 freedom
777777 maggie 159753 aaaaaa ginger princess joshua cheese amanda summer
ashley nicole chelsea biteme matthew access yankees 987654321 dallas austin
thunder taylor matrix william corvette hello martin heather secret merlin
diamond 1234qwer hammer silver 222222 88888888 anthony justin test123
bailey q1w2e3r4t5 patrick internet scooter orange 11111 golfer cookie
richard samantha bigdog guitar jackson whatever mickey chicken sparky
snoopy maverick phoenix camaro peanut morgan welcome falcon cowboy ferrari
samsung andrea smokey steelers joseph mercedes dakota arsenal eagles
melissa boomer booboo spider nascar monster tigers yellow xxxxxx 123123123
gateway marina diablo bulldog qwer1234 compaq purple hardcore banana
junior hannah 123654 porsche lakers iceman money cowboys 987654 london
tennis 999999 ncc1701 coffee scooby miller boston q1w2e3r4 brandon yamaha
chester mother forever johnny edward 333333 oliver redsox player nikita
knight fender barney midnight please brandy chicago badboy slayer rangers
charles angel flower rabbit wizard jasper enter rachel chris steven winner
adidas victoria natasha 1q2w3e4r jasmine winter prince marine fishing
cocacola casper james 232323 raiders 888888 marlboro gandalf asdfasdf
crystal 87654321 12344321 golden 8675309 cameron shannon madison abcdef
1qaz2wsx3edc asdf1234 letmein1 password1 password12 password123 passw0rd
pa55word p4ssword administrator admin123 root123 welcome1 welcome123
qwerty123 qwerty12 qwerty1 iloveyou1 iloveyou2 iloveu 123abc abcd1234
a123456 123456a aa123456 1234abcd zaq12wsx qazwsxedc 1qazxsw2 monkey1
dragon1 football1 baseball1 superman1 batman1 starwars1 shadow1 master1
princess1 sunshine1 lovely loveme lovers ilovegod 1q2w3e 1q2w3e4r5t
q1w2e3 qweasd qweasdzxc qwe123 asd123 zxc123 asdzxc 123qweasd 1qaz2wsx
asdfg qwert zxcvb poiuy lkjhg mnbvc qwertz azerty 11223344 12341234
1234554321 123654789 147258 147258369 147852 147852369 159357 258456
258963 321654 369258 456123 741852 741852963 789456 789456123 789123
852456 951753 963852 963852741 135790 246810 13579 24680 010203 121314
131415 212223 101010 202020 303030 102030 10203040 1020304050 112211
121121 123412 123451 1234512345 123456123456 0123456789 9876543210
11111111111 1111111111 1234123412 qwertyu qwertyui asdfghj asdfghjkl
zxcvbnm1 trustme secret1 secret123 hello123 hello1 freedom1 whatever1
qazxsw 1z2x3c4v zaq1xsw2 7758521 5201314 woaini 1314520 520520 aaaaa1
abc12345 abcde12345 abcdefg abcdefgh 1a2b3c 1a2b3c4d a1b2c3 a1b2c3d4
`;

/** O que se ve nos vazamentos brasileiros e nao aparece nas listas globais. */
const BRASIL = `
senha senha1 senha12 senha123 senha1234 senha12345 senha123456 minhasenha
novasenha senhasenha senhanova senhaforte senhafacil mudar123 123mudar
mudarsenha mudar trocar123 trocarsenha acesso acesso123 entrar entrar123
brasil brasil123 brasil2014 brasil2022 brasileiro brasileira flamengo
mengao corinthians timao palmeiras verdao saopaulo tricolor santos vasco
vascodagama gremio internacional inter colorado cruzeiro atletico galo
botafogo fogao fluminense bahia vitoria sport fortaleza ceara coritiba
athletico goias juventude paysandu remo jesus jesuscristo jesusteama
jesuseamor jesusmeama jesusvive jesusefiel deusefiel deuseamor deusmeama
deuseboms deusnocomando deusefiel123 gloriaadeus senhor aleluia salmos
salmo23 salmo91 familia minhafamilia felicidade saudade princesa
princesinha gatinha gatinho florzinha minhavida meuamor amorzinho amor123
amoreterno amormeu teamo euteamo teamomuito teadoro amomeufilho
amominhafilha meufilho minhafilha meusfilhos mamae papai mamaeepapai
painosso vovozinha beijinho beleza bonita bonito lindo linda lindinha
lindinho querida querido gostoso gostosa chocolate morango docinho
estrela estrelinha borboleta girassol cachorro cachorrinho bichinho
bolinha bebezinho anjinho anjodeluz futebol pagode carnaval abacaxi
laranja cerveja churrasco feijoada cachaca caipirinha picanha pizzaria
saudades obrigado obrigada vidaloka vidaboa nossasenhora aparecida
fatima conceicao rodrigo gabriel lucas matheus mateus pedro rafael
guilherme felipe bruno thiago tiago carlos fernando ricardo marcelo
eduardo leonardo gustavo vinicius henrique diego joaopedro joaovitor
antonio francisco paulo marcos alexandre roberto sergio fabio fabiana
juliana camila fernanda mariana beatriz larissa leticia gabriela bruna
aline patricia vanessa daniela carolina adriana anaclara mariaeduarda
maria isabela isabella sophia alice laura valentina helena julia manuela
luana luiza giovanna rafaela natalia tatiane priscila renata simone
sandra claudia cristina raimunda francisca antonia sebastiao benedito
`;

/**
 * As palavras que mais ganham "123", ano e exclamacao no fim. As variacoes sao
 * GERADAS (e nao escritas a mao) para a lista nao esquecer "palmeiras2026"
 * so porque alguem escreveu "palmeiras2025".
 */
const VARIATED = [
  'senha',
  'brasil',
  'flamengo',
  'mengao',
  'corinthians',
  'timao',
  'palmeiras',
  'verdao',
  'saopaulo',
  'santos',
  'vasco',
  'gremio',
  'inter',
  'cruzeiro',
  'atletico',
  'galo',
  'botafogo',
  'fluminense',
  'bahia',
  'jesus',
  'deus',
  'amor',
  'teamo',
  'familia',
  'princesa',
  'gatinha',
  'futebol',
  'mamae',
  'papai',
  'linda',
  'lindo',
  'password',
  'qwerty',
  'iloveyou',
  'admin',
  'abc',
  'love',
  'monkey',
  'dragon',
  'master',
  'welcome',
  'pizza',
  'gabriel',
  'lucas',
  'matheus',
  'pedro',
  'rafael',
  'felipe',
  'bruno',
  'maria',
  'julia',
  'amanda',
  'camila',
  'fernanda',
  'mariana',
  'beatriz',
  'larissa',
  'gabriela',
  'bruna',
  'carlos',
];

const SUFFIXES = [
  '',
  '1',
  '12',
  '123',
  '1234',
  '12345',
  '01',
  '10',
  '2023',
  '2024',
  '2025',
  '2026',
  '!',
  '@',
];

/** Mesma regra de `customerPasswordComparable`, aplicada na construcao. */
function comparable(entry: string): string {
  return entry
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s._-]+/gu, '');
}

function build(): ReadonlySet<string> {
  const entries = new Set<string>();
  const add = (raw: string) => {
    const value = comparable(raw);
    if (Array.from(value).length >= 5) entries.add(value);
  };
  for (const word of `${BASE}\n${BRASIL}`.split(/\s+/)) {
    if (word) add(word);
  }
  for (const word of VARIATED) {
    for (const suffix of SUFFIXES) add(`${word}${suffix}`);
  }
  return entries;
}

/** O conjunto, construido uma vez por processo. */
export const COMMON_CUSTOMER_PASSWORDS: ReadonlySet<string> = build();
