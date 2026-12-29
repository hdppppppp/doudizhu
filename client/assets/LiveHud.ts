import { Color, Label, Node, UIOpacity } from 'cc';
import { bidName, factorName, factors, myTurn, player, usesCallAndRob } from './Live';
import { kitty } from './CardLayout';
import { recorderRanks } from './props';
import type { LiveAction, TableView } from './Live';

const cream = '#FFF1C6', gold = '#FFCE67', mint = '#9DEBD1';
type Draw = {
    text: (str: string, x: number, y: number, size: number, ink: string) => Label,
    box: (x: number, y: number, w: number, h: number, r: number, fill: string, edge: string) => Node,
    button: (x: number, y: number, width: number, title: string, fill: string, edge: string, color: string,
        run: () => void) => Label,
};
export type Control = LiveAction | 'temp' | 'reset' | 'hint';

// Keep a single set of controls for every hand. The overlay only changes
// labels on a new move, or once per second for the deadline.
export class LiveHud {
    readonly root: Node;
    private room: Label;
    private score: Label;
    private turn: Label;
    private timer: Label;
    private role: Label;
    private back: Label;
    private leave: Label;
    private summary: Label;
    private status: Label;
    private auction: Label[];
    private doubling: Label[];
    private doubleOpacity: UIOpacity[];
    private doubleCost: Label;
    private recorderButton: Label;
    private recorderOpacity: UIOpacity;
    private recorderHelp: Label;
    private recorderFrame: Node;
    private recorderTitle: Label;
    private recorderNote: Label;
    private recorderCells: { rank: Label, count: Label }[];
    private recorderOpen = true;
    private gameId = '';
    private table?: TableView;
    private choices: Label[];
    private buttons: UIOpacity[];
    private next: Label;
    private classic = false;
    private quick = false;
    private coin = false;
    private wallet: Label;
    private leaveUntil = 0;
    private lastSecond = -1;

    constructor(root: Node, draw: Draw, run: (action: Control, value?: number) => void) {
        this.root = root;
        root.active = false;
        draw.box(158, 50, 248, 54, 24, '#123633', '#88B79D');
        this.room = draw.text('', 158, 49, 24, cream);
        this.score = draw.text('', 421, 49, 23, gold);
        draw.box(693, 50, 316, 54, 24, '#123633', '#88B79D');
        this.turn = draw.text('', 665, 49, 22, cream);
        this.timer = draw.text('', 808, 49, 25, gold);
        this.back = draw.button(952, 51, 140, '暂离', '#123633', '#D5B47C', cream, () => run('temp'));
        this.leave = draw.button(1133, 51, 166, '离开房间', '#123633', '#D5B47C', cream, () => {
            if (this.coin) return run('leave');
            if (Date.now() < this.leaveUntil) run('leave');
            else {
                this.leaveUntil = Date.now() + 3500;
                this.leave.string = this.classic ? '确认重开' : '确认离开';
            }
        });
        this.wallet = draw.text('', 640, 95, 20, gold);
        this.status = draw.text('', 752, kitty.y, 21, gold);
        this.recorderButton = draw.button(298, 119, 232, '记牌器', '#19564D', '#9EC1A8', cream, () => {
            if (this.table?.game.props?.recorderActive) {
                this.recorderOpen = !this.recorderOpen;
                this.showRecorder(this.table);
            } else if (this.table?.game.props?.recorder) run('use-prop');
        });
        this.recorderOpacity = this.recorderButton.node.parent!.addComponent(UIOpacity);
        this.recorderHelp = draw.text('', 298, 170, 17, '#C6EAD1');
        this.recorderFrame = draw.box(640, 184, 816, 58, 12, '#123633', '#88B79D');
        this.recorderTitle = draw.text('记牌器', 286, 174, 17, mint);
        this.recorderNote = draw.text('外部余牌', 286, 196, 16, '#C6EAD1');
        this.recorderCells = recorderRanks
            .map((rank, i) => ({ rank: draw.text(rank === '大' || rank === '小' ? rank + '王' : rank, 354 + i * 46, 172, 17, cream),
                count: draw.text('', 354 + i * 46, 195, 22, gold) }));
        this.summary = draw.text('', 640, 297, 37, gold);
        draw.box(86, 690, 104, 35, 11, '#FFD375', '#FFF0AA');
        this.role = draw.text('', 86, 690, 18, '#743805');
        this.auction = [0, 1].map(i => draw.button(512 + i * 256, 444, 224, '',
            i ? '#FFCE5B' : '#19564D', i ? '#FFF3A7' : '#9EC1A8', i ? '#733413' : cream, () => run('bid', i)));
        this.doubling = factors.map((factor, i) => draw.button(396 + i * 244, 444, 220,
            factorName[factor], ['#19564D', mint, '#FFCE5B'][i],
            ['#9EC1A8', '#DAFFEB', '#FFF3A7'][i], [cream, '#105041', '#733413'][i], () => {
                if (this.doubleOpacity[i].opacity === 255) run('double', factor);
            }));
        this.doubleOpacity = this.doubling.map(label => label.node.parent!.addComponent(UIOpacity));
        this.doubleCost = draw.text('', 884, 400, 17, '#C6EAD1');
        const actions: Control[] = ['pass', 'reset', 'hint', 'play'];
        this.choices = actions.map((action, i) => draw.button(319 + 214 * i, 444, 191, '',
            i === 3 ? '#FFCE5B' : i === 2 ? mint : '#19564D',
            i === 3 ? '#FFF3A7' : i === 2 ? '#DAFFEB' : '#9EC1A8',
            i === 3 ? '#733413' : i === 2 ? '#105041' : cream, () => {
                if (this.buttons[i].opacity === 255) run(this.bidding ? 'bid' : action, i);
            }));
        this.buttons = this.choices.map(label => label.node.parent!.addComponent(UIOpacity));
        this.next = draw.button(640, 444, 270, '返回好友房', '#FFCE5B', '#FFF3A7', '#733413', () => run('next'));
    }

    private bidding = false;

    show(table: TableView, classic: boolean) {
        const g = table.game, bidding = g.phase === 'bid', settled = g.phase === 'settled';
        const mine = myTurn(table), calling = bidding && usesCallAndRob(g), doubling = g.phase === 'double';
        this.root.active = true;
        this.table = table;
        if (this.gameId !== g.gameId) {
            this.gameId = g.gameId;
            this.recorderOpen = true;
        }
        this.showRecorder(table);
        this.bidding = bidding;
        const coinChanged = this.coin !== !!table.economy;
        this.coin = !!table.economy;
        if (coinChanged || this.classic !== classic || this.quick !== !!table.quick || settled) {
            this.classic = classic;
            this.quick = !!table.quick;
            this.cancelLeave();
        }
        this.room.string = table.economy ? table.economy.name + ' · 电脑' : classic ? '单机斗地主' : this.quick ? '免费经典局' : '好友房  ·  ' + table.code;
        const economy = table.economy, coins = economy?.settlement;
        this.wallet.string = !economy ? '' : coins ? '结算后金豆 ' + coins.balanceAfter +
            (table.wallet && table.wallet.balance !== coins.balanceAfter ? ' · 当前 ' + table.wallet.balance : '') :
            '金豆 ' + (table.wallet?.balance ?? '') + ' · 锁定 ' + economy.lockedAmount + ' · 本身份最多输 ' + economy.forfeitLoss;
        this.back.string = classic || (this.quick && settled) ? '‹ 大厅' : '暂离';
        this.leave.node.parent!.active = !(classic || this.quick) || !settled;
        this.next.string = classic || economy ? '再来一局' : this.quick ? '返回大厅选场' : '返回好友房';
        this.score.string = usesCallAndRob(g) ? '总倍率  ' + g.multiplier + ' 倍' : bidding ? '最高叫分  ' + g.highBid :
            '底分 ' + g.highBid + '  ·  ' + g.multiplier + ' 倍';
        if (economy) this.score.string = '底注 ' + economy.baseCoins + ' · ' + economy.effectiveMultiplier +
            (g.multiplier >= economy.multiplierCap ? '倍封顶' : '倍');
        this.score.fontSize = economy ? 20 : 23;
        this.turn.string = settled ? (g.scores[table.mySeat] > 0 ? '本局胜利' : '本局失利') :
            doubling ? (mine ? '请选择倍数' : '等待其他玩家') :
            calling && mine ? bidName(1, !!g.highBid) :
            mine ? bidding ? '请叫分' : '请出牌' : player(table, g.turn) + '  思考中';
        this.turn.node.setPosition((settled ? 693 : 665) - 640, 360 - 49, 0);
        this.turn.color = new Color().fromHEX(settled && g.scores[table.mySeat] > 0 ? gold : mine ? mint : cream);
        this.timer.node.active = !settled;
        this.role.string = bidding ? '我  待定' : g.landlord === table.mySeat ? '我  地主' : '我  农民';
        this.status.string = bidding ? '待揭晓' : g.landlord === table.mySeat ? '我是地主' : '已揭晓';
        if (doubling) {
            const factor = g.doubles?.[table.mySeat];
            this.summary.string = factor ? '我已选  ' + factorName[factor] : '是否加倍';
        } else if (bidding && g.finalRob) {
            this.summary.string = '最后一次抢地主';
        } else {
            this.summary.string = !bidding ? '' : calling && g.highBid ? '抢地主' :
                g.deal > 1 ? '重新发牌  ·  第 ' + g.deal + ' 轮' : '叫地主';
        }
        this.auction.forEach((label, i) => {
            label.node.parent!.active = calling && mine;
            label.string = bidName(i, !!g.highBid);
        });
        this.doubling.forEach((label, i) => {
            label.node.parent!.active = doubling && mine;
            this.doubleOpacity[i].opacity = i === 2 && g.props && g.props.superDouble < 1 ? 105 : 255;
            if (i === 2) label.string = g.props ? '超级加倍卡 ×4' : factorName[4];
        });
        this.doubleCost.node.active = doubling && mine && !!g.props;
        this.doubleCost.string = g.props?.superDouble ? '消耗 1 张卡' : '本局次数已用完';
        this.choices.forEach((label, i) => {
            label.node.parent!.active = !settled && !calling && !doubling;
            label.string = bidding ? (i ? i + ' 分' : '不叫') : ['不出', '重选', '提示', '出牌'][i];
            const enabled = bidding ? mine && (i === 0 || i > g.highBid) :
                i === 1 || (mine && (i !== 0 || !!g.target));
            this.buttons[i].opacity = enabled ? 255 : 105;
        });
        this.next.node.parent!.active = settled;
    }

    private showRecorder(table: TableView) {
        const g = table.game, props = g.props;
        const available = !!props && g.phase !== 'settled';
        const visible = available && props!.recorderActive && this.recorderOpen;
        this.recorderButton.node.parent!.active = available;
        this.recorderOpacity.opacity = props && (props.recorderActive || props.recorder > 0) ? 255 : 105;
        this.recorderButton.string = props?.recorderActive ? '记牌器 · ' + (this.recorderOpen ? '收起' : '展开') :
            '记牌器 ×' + (props?.recorder ?? 0);
        this.recorderHelp.node.active = available && !props!.recorderActive;
        this.recorderHelp.string = props?.recorder ? '点按启用 · 持续本局' : '本局次数已用完';
        this.recorderFrame.active = this.recorderTitle.node.active = this.recorderNote.node.active = visible;
        this.recorderCells.forEach(({ rank, count }, i) => {
            rank.node.active = count.node.active = visible;
            const remaining = g.recorder?.[i];
            count.string = remaining === undefined ? '—' : String(remaining);
            count.color = new Color().fromHEX(remaining === 0 ? '#88B79D' : gold);
        });
    }

    tick(seconds: number) {
        if (this.lastSecond !== seconds) {
            this.lastSecond = seconds;
            this.timer.string = String(seconds);
            this.timer.color = new Color().fromHEX(seconds < 4 ? '#FF997B' : gold);
        }
        if (this.leaveUntil && Date.now() >= this.leaveUntil) this.cancelLeave();
    }

    cancelLeave() {
        this.leaveUntil = 0;
        this.leave.string = this.classic ? '重新开局' : this.coin ? '认输离桌' : this.quick ? '结束对局' : '离开房间';
    }
}
