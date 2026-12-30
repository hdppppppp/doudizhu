import { Color, Label, Node, UIOpacity } from 'cc';
import { bidName, factorName, factors, myTurn, revealedHands, usesCallAndRob } from './Live';
import { actionY, amount, belowEntryMinimum } from './TablePresentation';
import { kitty, recorder } from './CardLayout';
import type { LiveAction, TableView } from './Live';

const cream = '#F1F7FF', gold = '#FFCE67', mint = '#9DEBD1';
export type Draw = {
    image?: (key: string, x: number, y: number, w: number, h: number) => Node | undefined,
    text: (str: string, x: number, y: number, size: number, ink: string) => Label,
    box: (x: number, y: number, w: number, h: number, r: number, fill: string, edge: string) => Node,
    button: (x: number, y: number, width: number, title: string, fill: string, edge: string, color: string,
        run: () => void) => Label,
};
export type Control = LiveAction | 'temp' | 'reset' | 'hint' | 'result';

export class LiveHud {
    readonly root: Node;
    private room: Label;
    private roomTitle = '';
    private progress = '';
    private score: Label;
    private timer: Label;
    private timerFrame: Node;
    private role: Label;
    private landlordHat?: Node;
    private farmerHat?: Node;
    private selfName: Label;
    private back: Label;
    private leave: Label;
    private summary: Label;
    private status: Label;
    private auction: Label[];
    private doubling: Label[];
    private doubleOpacity: UIOpacity[];
    private doubleCost: Label;
    private revealButton: Label;
    private recorderButton: Label;
    private recorderOpacity: UIOpacity;
    private recorderIcon?: Node;
    private recorderFrame: Node;
    private recorderCells: { rank: Label, count: Label }[];
    private recorderOpen = true;
    private gameId = '';
    private table?: TableView;
    private choices: Label[];
    private buttons: UIOpacity[];
    private next: Label;
    private result: Label;
    private classic = false;
    private quick = false;
    private coin = false;
    private wallet: Label;
    private walletHasIcon = false;
    private multiplierHasIcon = false;
    private walletDetails: Node;
    private walletInfo: Label[];
    private leaveUntil = 0;
    private lastSecond = -1;
    private bidding = false;

    constructor(root: Node, draw: Draw, run: (action: Control, value?: number) => void) {
        this.root = root;
        root.active = false;
        this.recorderIcon = draw.image?.('recorder', 42, 42, 52, 52);
        this.recorderButton = draw.button(recorder.buttonX, recorder.y, recorder.buttonWidth, '记牌器', this.recorderIcon ? 'none' : '#19564D', '#9EC1A8', cream, () => {
            if (this.table?.game.props?.recorderActive) {
                this.recorderOpen = !this.recorderOpen;
                this.showRecorder(this.table);
            }
        });
        this.recorderButton.fontSize = 18;
        if (this.recorderIcon) this.recorderButton.node.setPosition(32, 0, 0);
        this.recorderOpacity = this.recorderButton.node.parent!.addComponent(UIOpacity);
        this.recorderFrame = draw.box(recorder.x, recorder.y, recorder.width, recorder.height, 8, '#E2ECFA', '#B4CDEE');
        this.recorderCells = ['大', '小', '2', 'A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3']
            .map((rank, i) => ({ rank: draw.text(rank, recorder.firstX + i * recorder.step, recorder.rankY, 18, i === 0 ? '#B53330' : '#24456E'),
                count: draw.text('', recorder.firstX + i * recorder.step, recorder.countY, 22, '#B04424') }));
        this.status = draw.text('', kitty.x, 94, 16, '#D7E7FC');
        this.revealButton = draw.button(208, actionY, 224, '明牌 ×2', '#FFCE5B', '#FFF3A7', '#733413', () => {
            if (this.table?.game.canReveal) run('reveal');
        });
        this.revealButton.fontSize = 27;
        this.back = draw.button(1038, 44, 112, '暂离', '#123633', '#84ACD5', cream, () => run('temp'));
        this.back.fontSize = 23;
        this.leave = draw.button(1176, 44, 160, '离开房间', '#123633', '#84ACD5', cream, () => {
            if (this.coin) return;
            if (Date.now() < this.leaveUntil) run('leave');
            else {
                this.leaveUntil = Date.now() + 3500;
                this.leave.string = this.classic ? '确认重开' : '确认离开';
            }
        });
        this.leave.fontSize = 23;
        this.room = draw.text('', 640, 148, 21, '#BBD3F0');
        this.summary = draw.text('', 640, 264, 28, gold);
        const clockY = actionY - 3;
        const clock = draw.image?.('clock', 640, clockY, 88, 88);
        this.timerFrame = clock ?? draw.box(640, actionY, 64, 64, 32, '#FFD36A', '#FFF3B9');
        // Centre the digits on the dial, independently of the bells and feet.
        this.timer = draw.text('', 640, clock ? clockY : actionY, 32, '#743805');
        this.timer.lineHeight = 32;

        draw.box(640, 696, 1280, 48, 0, '#163461', '#163461').addComponent(UIOpacity).opacity = 208;
        draw.image?.('footer', 640, 694, 1280, 52);
        const self = draw.image?.('avatarSelf', 62, 690, 50, 50);
        if (self) draw.image?.('avatarFrame', 62, 690, 52, 52);
        else {
            draw.box(62, 692, 48, 48, 24, '#315C92', '#96BBE7');
            draw.text('我', 62, 692, 24, cream);
        }
        this.landlordHat = draw.image?.('landlordHat', 114, 690, 34, 30);
        this.farmerHat = draw.image?.('farmerHat', 114, 690, 31, 34);
        this.role = draw.text('', 166, 692, 18, gold);
        this.selfName = draw.text('', 302, 692, 21, cream);
        const bean = draw.image?.('bean', 438, 690, 34, 34);
        this.walletHasIcon = !!bean;
        this.wallet = draw.button(528, 692, 240, '', bean ? 'none' : '#123633', '#84ACD5', gold, () => {
            if (this.coin) this.walletDetails.active = !this.walletDetails.active;
        });
        if (bean) {
            bean.parent = this.wallet.node.parent;
            bean.setPosition(-90, 0, 0);
            const backing = draw.image?.('walletBg', 528, 692, 240, 38);
            if (backing) {
                backing.parent = this.wallet.node.parent;
                backing.setPosition(0, 0, 0);
                backing.setSiblingIndex(0);
            }
            this.wallet.node.setPosition(12, 0, 0);
        }
        this.wallet.fontSize = 22;
        const multiplier = draw.image?.('multiplier', 882, 692, 34, 34);
        this.multiplierHasIcon = !!multiplier;
        this.score = draw.text('', 974, 692, 22, gold);
        this.walletDetails = new Node('WalletDetails');
        this.walletDetails.layer = root.layer;
        this.walletDetails.parent = root;
        draw.box(528, 598, 440, 116, 14, '#172F60', '#84ACD5').parent = this.walletDetails;
        this.walletInfo = [570, 602, 634].map(y => {
            const label = draw.text('', 528, y, 20, cream);
            label.node.parent = this.walletDetails;
            return label;
        });
        this.walletDetails.active = false;

        this.auction = [0, 1].map(i => draw.button(480 + i * 320, actionY, 224, '',
            i ? '#FFCE5B' : '#19564D', i ? '#FFF3A7' : '#9EC1A8', i ? '#733413' : cream, () => run('bid', i)));
        const doubleX = [1080, 444, 824], doubleWidth = [200, 208, 264];
        this.doubling = factors.map((factor, i) => draw.button(doubleX[i], actionY, doubleWidth[i],
            factorName[factor], i ? '#FFCE5B' : '#19564D', i ? '#FFF3A7' : '#9EC1A8',
            i ? '#733413' : cream, () => {
                if (this.doubleOpacity[i].opacity === 255) run('double', factor);
            }));
        this.doubleOpacity = this.doubling.map(label => label.node.parent!.addComponent(UIOpacity));
        this.doubleCost = draw.text('', 824, 366, 17, '#C7DCF6');
        const actions: Control[] = ['pass', 'reset', 'hint', 'play'];
        this.choices = actions.map((action, i) => draw.button([292, 500, 780, 988][i], actionY, 184, '',
            i === 3 ? '#FFCE5B' : i === 2 ? mint : '#19564D',
            i === 3 ? '#FFF3A7' : i === 2 ? '#DAFFEB' : '#9EC1A8',
            i === 3 ? '#733413' : i === 2 ? '#105041' : cream, () => {
                if (this.buttons[i].opacity === 255) run(this.bidding ? 'bid' : action, i);
            }));
        this.buttons = this.choices.map(label => label.node.parent!.addComponent(UIOpacity));
        this.result = draw.button(480, actionY, 240, '查看结算', '#19564D', '#9EC1A8', cream, () => run('result'));
        this.next = draw.button(800, actionY, 270, '再来一局', '#FFCE5B', '#FFF3A7', '#733413', () => run('next'));
    }

    show(table: TableView, classic: boolean, replay = false) {
        const g = table.game, bidding = g.phase === 'bid', settled = g.phase === 'settled';
        const mine = myTurn(table), calling = bidding && usesCallAndRob(g), doubling = g.phase === 'double';
        this.root.active = true;
        this.table = table;
        if (this.gameId !== g.gameId) {
            this.gameId = g.gameId;
            this.recorderOpen = true;
            this.walletDetails.active = false;
        }
        this.showRecorder(table);
        const revealed = !!g.revealed?.[table.mySeat];
        this.revealButton.node.parent!.active = !settled && !!g.canReveal && !revealed;
        this.revealButton.string = '明牌 ×' + (g.revealFactor || 2);
        this.bidding = bidding;
        const coinChanged = this.coin !== !!table.economy;
        this.coin = !!table.economy;
        if (coinChanged || this.classic !== classic || this.quick !== !!table.quick || settled) {
            this.classic = classic;
            this.quick = !!table.quick;
            this.cancelLeave();
        }
        const economy = table.economy;
        const roomName = economy ? economy.name : classic ? '单机' : this.quick ? '经典' : '房间 ' + table.code;
        this.roomTitle = roomName + '    ' + (economy ? '底注 ' + economy.baseCoins : '底分 ' + (g.highBid || 1));
        this.room.string = this.progress || this.roomTitle;
        this.room.node.setPosition(0, 360 - (replay ? 94 : revealedHands(table).length ? 112 : 148), 0);
        this.selfName.string = Array.from(table.seats[table.mySeat]?.username || '玩家').slice(0, 7).join('');
        this.wallet.node.parent!.active = !!economy;
        this.wallet.string = (this.walletHasIcon ? '' : '金豆 ') + amount(table.wallet?.balance ?? economy?.settlement?.balanceAfter ?? 0);
        if (!economy) this.walletDetails.active = false;
        this.walletInfo[0].string = '可用金豆  ' + amount(table.wallet?.available ?? 0);
        this.walletInfo[1].string = '本局锁定  ' + amount(economy?.lockedAmount ?? 0);
        this.walletInfo[2].string = economy?.openingBalances ? '开局金豆  ' + amount(economy.openingBalances[table.mySeat]) :
            '本局底注  ' + amount(economy?.baseCoins ?? 0);
        this.back.string = classic || (this.quick && settled) ? '大厅' : '暂离';
        this.leave.node.parent!.active = !this.coin && (!(classic || this.quick) || !settled);
        this.next.string = belowEntryMinimum(table) ? '余额不足，回大厅' : classic || economy ? '再来一局' : this.quick ? '返回大厅选场' : '返回好友房';
        this.score.string = (this.multiplierHasIcon ? '' : '倍数  ') + amount(economy?.effectiveMultiplier ?? g.multiplier) +
            (economy?.multiplierCap !== undefined && g.multiplier >= economy.multiplierCap ? ' · 封顶' : '');
        this.score.fontSize = this.score.string.length > 11 ? 15 : this.score.string.length > 8 ? 18 : 22;
        this.timer.node.active = this.timerFrame.active = !settled;
        this.role.string = (bidding ? '身份待定' : g.landlord === table.mySeat ? '地主' : '农民') + (revealed ? ' · 明牌' : '');
        if (this.landlordHat) this.landlordHat.active = !bidding && g.landlord === table.mySeat;
        if (this.farmerHat) this.farmerHat.active = !bidding && g.landlord !== table.mySeat;
        this.status.node.active = bidding && !replay;
        this.status.string = '底牌';
        this.summary.string = bidding && g.deal > 1 ? '重新发牌 · 第 ' + g.deal + ' 轮' : '';
        this.auction.forEach((label, i) => {
            label.node.parent!.active = calling && mine;
            label.string = bidName(i, !!g.highBid);
        });
        this.doubling.forEach((label, i) => {
            label.node.parent!.active = doubling && mine;
            this.doubleOpacity[i].opacity = i === 2 && g.props && g.props.superDouble < 1 ? 105 : 255;
            if (i === 2) label.string = '超级加倍 ×4';
        });
        this.doubleCost.node.active = doubling && mine && !!g.props;
        this.doubleCost.string = g.props?.superDouble ? '余 ' + g.props.superDouble + ' 张' : '卡已用完';
        this.choices.forEach((label, i) => {
            label.node.parent!.active = !settled && !calling && !doubling;
            label.string = bidding ? (i ? i + ' 分' : '不叫') : ['不出', '重选', '提示', '出牌'][i];
            const enabled = bidding ? mine && (i === 0 || i > g.highBid) :
                i === 1 || (mine && (i !== 0 || !!g.target));
            this.buttons[i].opacity = enabled ? 255 : 105;
        });
        this.result.node.parent!.active = this.next.node.parent!.active = settled;
        this.back.node.parent!.active = !replay;
        if (replay) {
            // The native playback bar owns all input. Keep the real seats, roles, stake and multiplier.
            this.timer.node.active = this.timerFrame.active = this.doubleCost.node.active = false;
            this.summary.string = '';
            this.walletDetails.active = false;
            for (const control of [this.leave, this.wallet, this.revealButton, this.result, this.next,
                ...this.auction, ...this.doubling, ...this.choices]) control.node.parent!.active = false;
        }
    }

    setProgress(text: string) {
        this.progress = text;
        this.room.string = text || this.roomTitle;
    }

    private showRecorder(table: TableView) {
        const g = table.game, props = g.props;
        const available = !!props && g.phase !== 'settled';
        const visible = available && props!.recorderActive && this.recorderOpen;
        this.recorderButton.node.parent!.active = available;
        if (this.recorderIcon) this.recorderIcon.active = available;
        this.recorderOpacity.opacity = props?.recorderActive ? 255 : 105;
        this.recorderButton.string = props?.recorderActive ? '记牌器 ' + (this.recorderOpen ? '‹' : '›') :
            '记牌器 未启用';
        if (this.recorderIcon) this.recorderButton.string = props?.recorderActive ? this.recorderOpen ? '收起' : '展开' : '未启用';
        this.recorderFrame.active = visible;
        this.recorderCells.forEach(({ rank, count }, i) => {
            rank.node.active = count.node.active = visible;
            const remaining = g.recorder?.[i];
            count.string = remaining === undefined ? '—' : String(remaining);
            count.color = new Color().fromHEX(remaining === 0 ? '#8EA6C3' : '#B04424');
        });
    }

    tick(seconds: number) {
        if (this.lastSecond !== seconds) {
            this.lastSecond = seconds;
            this.timer.string = String(seconds);
            this.timer.color = new Color().fromHEX(seconds < 4 ? '#AF321F' : '#743805');
        }
        if (this.leaveUntil && Date.now() >= this.leaveUntil) this.cancelLeave();
    }

    cancelLeave() {
        this.leaveUntil = 0;
        this.leave.string = this.classic ? '重新开局' : this.quick ? '结束对局' : '离开房间';
    }
}
