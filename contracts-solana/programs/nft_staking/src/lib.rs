//! BIG Staking - multi-tenant NFT staking program.
//!
//! * One platform config (treasury + flat fee per NFT with a per-transaction cap).
//! * Any founder can create_pool for a collection (verified collection or verified creator),
//!   choosing FreezeDelegate (non-custodial: NFT stays in the holder's wallet, frozen via the
//!   Metaplex delegate) or Vault (custodial: NFT moves to a pool-owned ATA).
//! * Rewards accrue per second per NFT from a funded SPL reward vault, scaled by optional
//!   per-mint rarity multipliers (1:1s / rare traits).
//! * Batching = several stake_nft / claim_rewards / unstake_nft instructions in one tx; the fee
//!   cap is enforced across the whole tx through instruction-sysvar introspection.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
    pubkey,
    sysvar::instructions as ix_sysvar,
};
use anchor_lang::{system_program, Discriminator};
use anchor_spl::associated_token::{self, get_associated_token_address, AssociatedToken};
use anchor_spl::token::{self, Approve, CloseAccount, Mint, Revoke, Token, TokenAccount, Transfer};

pub mod math;
pub mod metadata;

declare_id!("3jaWvkLtXrtUwXaAHUafKbJ4iBrjDKEFPAqHgu8vuagH");

pub const TOKEN_METADATA_ID: Pubkey = pubkey!("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
pub const PLATFORM_SEED: &[u8] = b"platform";
pub const POOL_SEED: &[u8] = b"pool";
pub const REWARD_VAULT_SEED: &[u8] = b"reward_vault";
pub const STAKE_SEED: &[u8] = b"stake";
pub const USER_SEED: &[u8] = b"user";
pub const MULTIPLIER_SEED: &[u8] = b"multiplier";
/// Metaplex Token Metadata instruction indexes.
const MPL_FREEZE_DELEGATED: u8 = 26;
const MPL_THAW_DELEGATED: u8 = 27;
/// Hard ceiling on the per-NFT platform fee (0.01 SOL).
pub const MAX_FEE_PER_NFT_LAMPORTS: u64 = 10_000_000;

#[program]
pub mod nft_staking {
    use super::*;

    pub fn initialize_platform(
        ctx: Context<InitializePlatform>,
        treasury: Pubkey,
        fee_per_nft_lamports: u64,
        max_fee_per_tx_lamports: u64,
    ) -> Result<()> {
        require!(fee_per_nft_lamports <= MAX_FEE_PER_NFT_LAMPORTS, StakingError::FeeTooHigh);
        let p = &mut ctx.accounts.platform;
        p.authority = ctx.accounts.authority.key();
        p.treasury = treasury;
        p.fee_per_nft_lamports = fee_per_nft_lamports;
        p.max_fee_per_tx_lamports = max_fee_per_tx_lamports;
        p.pool_count = 0;
        p.bump = ctx.bumps.platform;
        Ok(())
    }

    pub fn update_platform(
        ctx: Context<UpdatePlatform>,
        treasury: Option<Pubkey>,
        fee_per_nft_lamports: Option<u64>,
        max_fee_per_tx_lamports: Option<u64>,
        new_authority: Option<Pubkey>,
    ) -> Result<()> {
        let p = &mut ctx.accounts.platform;
        if let Some(t) = treasury {
            p.treasury = t;
        }
        if let Some(f) = fee_per_nft_lamports {
            require!(f <= MAX_FEE_PER_NFT_LAMPORTS, StakingError::FeeTooHigh);
            p.fee_per_nft_lamports = f;
        }
        if let Some(c) = max_fee_per_tx_lamports {
            p.max_fee_per_tx_lamports = c;
        }
        if let Some(a) = new_authority {
            p.authority = a;
        }
        Ok(())
    }

    pub fn create_pool(ctx: Context<CreatePool>, params: CreatePoolParams) -> Result<()> {
        require!(params.verify_mode <= metadata::VERIFY_CREATOR, StakingError::InvalidVerifyMode);
        require!(
            (0..=math::MAX_LOCKUP_SECONDS).contains(&params.lockup_seconds),
            StakingError::LockupTooLong
        );
        let now = Clock::get()?.unix_timestamp;
        let platform = &mut ctx.accounts.platform;
        let pool = &mut ctx.accounts.pool;
        pool.id = platform.pool_count;
        pool.admin = ctx.accounts.admin.key();
        pool.collection_key = params.collection_key;
        pool.verify_mode = params.verify_mode;
        pool.reward_mint = ctx.accounts.reward_mint.key();
        pool.reward_vault = ctx.accounts.reward_vault.key();
        pool.daily_emission_per_nft = params.daily_emission_per_nft;
        pool.lockup_seconds = params.lockup_seconds;
        pool.staking_mode = params.staking_mode;
        pool.paused = false;
        pool.acc_reward_per_unit = 0;
        pool.last_update = now;
        pool.total_staked = 0;
        pool.total_weight = 0;
        pool.bump = ctx.bumps.pool;
        platform.pool_count = platform.pool_count.checked_add(1).ok_or(StakingError::MathOverflow)?;
        emit!(PoolCreated {
            pool: pool.key(),
            id: pool.id,
            admin: pool.admin,
            collection_key: pool.collection_key,
            reward_mint: pool.reward_mint,
            staking_mode: pool.staking_mode,
        });
        Ok(())
    }

    pub fn fund_rewards(ctx: Context<FundRewards>, amount: u64) -> Result<()> {
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.funder_token_account.to_account_info(),
                    to: ctx.accounts.reward_vault.to_account_info(),
                    authority: ctx.accounts.funder.to_account_info(),
                },
            ),
            amount,
        )?;
        emit!(RewardsFunded { pool: ctx.accounts.pool.key(), amount });
        Ok(())
    }

    pub fn set_pool_config(ctx: Context<SetPoolConfig>, params: PoolConfigParams) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let pool = &mut ctx.accounts.pool;
        update_pool(pool, now)?; // settle accumulator before any rate / pause change
        if let Some(d) = params.daily_emission_per_nft {
            pool.daily_emission_per_nft = d;
        }
        if let Some(l) = params.lockup_seconds {
            require!((0..=math::MAX_LOCKUP_SECONDS).contains(&l), StakingError::LockupTooLong);
            pool.lockup_seconds = l;
        }
        if let Some(p) = params.paused {
            pool.paused = p;
        }
        if let Some(a) = params.new_admin {
            pool.admin = a;
        }
        Ok(())
    }

    /// Per-mint multiplier PDA (1:1s, rare traits). Applies at stake time and refreshes on claim.
    pub fn set_rarity_multiplier(ctx: Context<SetRarityMultiplier>, bps: u32) -> Result<()> {
        require!(math::valid_multiplier(bps), StakingError::MultiplierOutOfRange);
        let m = &mut ctx.accounts.multiplier;
        m.pool = ctx.accounts.pool.key();
        m.nft_mint = ctx.accounts.nft_mint.key();
        m.bps = bps;
        m.bump = ctx.bumps.multiplier;
        Ok(())
    }

    pub fn withdraw_unused_rewards(ctx: Context<WithdrawUnusedRewards>, amount: u64) -> Result<()> {
        require!(amount <= ctx.accounts.reward_vault.amount, StakingError::InsufficientRewards);
        let id = ctx.accounts.pool.id.to_le_bytes();
        let bump = [ctx.accounts.pool.bump];
        let seeds: &[&[u8]] = &[POOL_SEED, &id, &bump];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.reward_vault.to_account_info(),
                    to: ctx.accounts.destination.to_account_info(),
                    authority: ctx.accounts.pool.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;
        Ok(())
    }

    pub fn stake_nft(ctx: Context<StakeNft>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let a = &ctx.accounts;
        require!(!a.pool.paused, StakingError::PoolPaused);
        let mint_key = a.nft_mint.key();
        let pool_key = a.pool.key();

        // 1. collection / creator membership
        verify_membership(&a.nft_metadata, &mint_key, a.pool.verify_mode, &a.pool.collection_key)?;
        // 2. multiplier (PDA address enforced by seeds; uninitialized => 1.0x)
        let weight = read_multiplier(&a.multiplier)?;
        // 3. platform fee (flat per NFT, capped per tx)
        let fee = fee_for_this_ix(&a.instructions, &a.platform)?;
        charge_fee(&a.owner, &a.treasury, &a.system_program, fee)?;

        // 4. custody
        let id = a.pool.id.to_le_bytes();
        let bump = [a.pool.bump];
        let seeds: &[&[u8]] = &[POOL_SEED, &id, &bump];
        match a.pool.staking_mode {
            StakingMode::FreezeDelegate => {
                token::approve(
                    CpiContext::new(
                        a.token_program.to_account_info(),
                        Approve {
                            to: a.owner_nft_account.to_account_info(),
                            delegate: a.pool.to_account_info(),
                            authority: a.owner.to_account_info(),
                        },
                    ),
                    1,
                )?;
                mpl_freeze_or_thaw(
                    MPL_FREEZE_DELEGATED,
                    &a.pool.to_account_info(),
                    &a.owner_nft_account.to_account_info(),
                    &a.nft_edition,
                    &a.nft_mint.to_account_info(),
                    &a.token_program.to_account_info(),
                    &a.token_metadata_program,
                    seeds,
                )?;
            }
            StakingMode::Vault => {
                require_keys_eq!(
                    a.nft_escrow.key(),
                    get_associated_token_address(&pool_key, &mint_key),
                    StakingError::InvalidEscrow
                );
                associated_token::create_idempotent(CpiContext::new(
                    a.associated_token_program.to_account_info(),
                    associated_token::Create {
                        payer: a.owner.to_account_info(),
                        associated_token: a.nft_escrow.to_account_info(),
                        authority: a.pool.to_account_info(),
                        mint: a.nft_mint.to_account_info(),
                        system_program: a.system_program.to_account_info(),
                        token_program: a.token_program.to_account_info(),
                    },
                ))?;
                token::transfer(
                    CpiContext::new(
                        a.token_program.to_account_info(),
                        Transfer {
                            from: a.owner_nft_account.to_account_info(),
                            to: a.nft_escrow.to_account_info(),
                            authority: a.owner.to_account_info(),
                        },
                    ),
                    1,
                )?;
            }
        }

        // 5. accounting
        let owner_key = ctx.accounts.owner.key();
        let pool = &mut ctx.accounts.pool;
        update_pool(pool, now)?;
        pool.total_staked = pool.total_staked.checked_add(1).ok_or(StakingError::MathOverflow)?;
        pool.total_weight = pool.total_weight.checked_add(weight as u64).ok_or(StakingError::MathOverflow)?;
        let acc = pool.acc_reward_per_unit;

        let s = &mut ctx.accounts.stake_record;
        s.owner = owner_key;
        s.pool = pool_key;
        s.nft_mint = mint_key;
        s.staked_at = now;
        s.weight_bps = weight;
        s.reward_debt = math::reward_debt(weight, acc).ok_or(StakingError::MathOverflow)?;
        s.bump = ctx.bumps.stake_record;

        let u = &mut ctx.accounts.user_state;
        if u.owner == Pubkey::default() {
            u.owner = owner_key;
            u.pool = pool_key;
            u.bump = ctx.bumps.user_state;
        }
        u.staked_count = u.staked_count.saturating_add(1);

        emit!(Staked { pool: pool_key, owner: owner_key, nft_mint: mint_key, weight_bps: weight, fee_lamports: fee });
        Ok(())
    }

    pub fn claim_rewards(ctx: Context<ClaimRewards>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let fee = fee_for_this_ix(&ctx.accounts.instructions, &ctx.accounts.platform)?;
        charge_fee(&ctx.accounts.owner, &ctx.accounts.treasury, &ctx.accounts.system_program, fee)?;
        let new_weight = read_multiplier(&ctx.accounts.multiplier)?;

        let owed = {
            let pool = &mut ctx.accounts.pool;
            update_pool(pool, now)?;
            let s = &mut ctx.accounts.stake_record;
            let owed = math::pending(s.weight_bps, pool.acc_reward_per_unit, s.reward_debt)
                .ok_or(StakingError::MathOverflow)?;
            // refresh multiplier after settling at the old weight
            pool.total_weight = pool
                .total_weight
                .checked_sub(s.weight_bps as u64)
                .and_then(|w| w.checked_add(new_weight as u64))
                .ok_or(StakingError::MathOverflow)?;
            s.weight_bps = new_weight;
            s.reward_debt = math::reward_debt(new_weight, pool.acc_reward_per_unit).ok_or(StakingError::MathOverflow)?;
            owed
        };
        settle_and_pay(
            &mut ctx.accounts.user_state,
            owed,
            &ctx.accounts.pool,
            &ctx.accounts.reward_vault,
            &ctx.accounts.owner_reward_account,
            &ctx.accounts.token_program,
        )
    }

    pub fn unstake_nft(ctx: Context<UnstakeNft>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        {
            let a = &ctx.accounts;
            require!(
                math::is_unlocked(now, a.stake_record.staked_at, a.pool.lockup_seconds, a.pool.paused),
                StakingError::StillLocked
            );
            let fee = fee_for_this_ix(&a.instructions, &a.platform)?;
            charge_fee(&a.owner, &a.treasury, &a.system_program, fee)?;
            release_custody(
                &a.pool,
                &a.owner,
                &a.nft_mint,
                &a.nft_edition,
                &a.owner_nft_account,
                &a.nft_escrow,
                &a.token_metadata_program,
                &a.token_program,
            )?;
        }
        let owed = {
            let pool = &mut ctx.accounts.pool;
            update_pool(pool, now)?;
            let s = &ctx.accounts.stake_record;
            let owed = math::pending(s.weight_bps, pool.acc_reward_per_unit, s.reward_debt)
                .ok_or(StakingError::MathOverflow)?;
            pool.total_staked = pool.total_staked.saturating_sub(1);
            pool.total_weight = pool.total_weight.saturating_sub(s.weight_bps as u64);
            owed
        };
        ctx.accounts.user_state.staked_count = ctx.accounts.user_state.staked_count.saturating_sub(1);
        emit!(Unstaked {
            pool: ctx.accounts.pool.key(),
            owner: ctx.accounts.owner.key(),
            nft_mint: ctx.accounts.nft_mint.key()
        });
        settle_and_pay(
            &mut ctx.accounts.user_state,
            owed,
            &ctx.accounts.pool,
            &ctx.accounts.reward_vault,
            &ctx.accounts.owner_reward_account,
            &ctx.accounts.token_program,
        )
        // stake_record is closed to the owner by the close constraint
    }

    /// Always-available, fee-free exit that forfeits unsettled rewards. Lockup is bypassed when the
    /// pool is paused or its reward vault is empty, so NFTs can never be trapped.
    pub fn emergency_unstake(ctx: Context<EmergencyUnstake>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        {
            let a = &ctx.accounts;
            require!(
                math::emergency_allowed(
                    now,
                    a.stake_record.staked_at,
                    a.pool.lockup_seconds,
                    a.pool.paused,
                    a.reward_vault.amount
                ),
                StakingError::StillLocked
            );
            release_custody(
                &a.pool,
                &a.owner,
                &a.nft_mint,
                &a.nft_edition,
                &a.owner_nft_account,
                &a.nft_escrow,
                &a.token_metadata_program,
                &a.token_program,
            )?;
        }
        let pool = &mut ctx.accounts.pool;
        update_pool(pool, now)?;
        let s = &ctx.accounts.stake_record;
        let forfeited = math::pending(s.weight_bps, pool.acc_reward_per_unit, s.reward_debt).unwrap_or(0);
        pool.total_staked = pool.total_staked.saturating_sub(1);
        pool.total_weight = pool.total_weight.saturating_sub(s.weight_bps as u64);
        ctx.accounts.user_state.staked_count = ctx.accounts.user_state.staked_count.saturating_sub(1);
        emit!(EmergencyUnstaked {
            pool: ctx.accounts.pool.key(),
            owner: ctx.accounts.owner.key(),
            nft_mint: ctx.accounts.nft_mint.key(),
            forfeited
        });
        Ok(())
    }
}

// ============================================================================ helpers

fn update_pool(pool: &mut Pool, now: i64) -> Result<()> {
    if !pool.paused && now > pool.last_update {
        let inc = math::acc_increment(now - pool.last_update, pool.daily_emission_per_nft)
            .ok_or(StakingError::MathOverflow)?;
        pool.acc_reward_per_unit = pool.acc_reward_per_unit.checked_add(inc).ok_or(StakingError::MathOverflow)?;
    }
    pool.last_update = now;
    Ok(())
}

fn verify_membership(meta_ai: &AccountInfo, mint: &Pubkey, verify_mode: u8, key: &Pubkey) -> Result<()> {
    let (expected, _) = Pubkey::find_program_address(
        &[b"metadata", TOKEN_METADATA_ID.as_ref(), mint.as_ref()],
        &TOKEN_METADATA_ID,
    );
    require_keys_eq!(meta_ai.key(), expected, StakingError::InvalidMetadata);
    require_keys_eq!(*meta_ai.owner, TOKEN_METADATA_ID, StakingError::InvalidMetadata);
    let data = meta_ai.try_borrow_data()?;
    let parsed = metadata::parse(&data).ok_or(StakingError::InvalidMetadata)?;
    require_keys_eq!(parsed.mint, *mint, StakingError::InvalidMetadata);
    require!(metadata::matches_pool(&parsed, verify_mode, key), StakingError::NotInCollection);
    Ok(())
}

fn read_multiplier(ai: &AccountInfo) -> Result<u32> {
    if ai.owner != &crate::ID || ai.data_is_empty() {
        return Ok(math::BPS as u32);
    }
    let data = ai.try_borrow_data()?;
    let m = RarityMultiplier::try_deserialize(&mut &data[..])?;
    Ok(m.bps)
}

fn is_fee_bearing(d: &[u8]) -> bool {
    d == instruction::StakeNft::DISCRIMINATOR
        || d == instruction::UnstakeNft::DISCRIMINATOR
        || d == instruction::ClaimRewards::DISCRIMINATOR
}

/// Count earlier fee-bearing instructions of this program in the same tx and charge the marginal
/// fee, so N batched instructions pay exactly min(N * fee_per_nft, max_fee_per_tx).
fn fee_for_this_ix(ix_ai: &AccountInfo, platform: &Platform) -> Result<u64> {
    let current = ix_sysvar::load_current_index_checked(ix_ai)? as usize;
    let mut prior: u64 = 0;
    for i in 0..current {
        let ix = ix_sysvar::load_instruction_at_checked(i, ix_ai)?;
        if ix.program_id == crate::ID && ix.data.len() >= 8 && is_fee_bearing(&ix.data[..8]) {
            prior += 1;
        }
    }
    Ok(math::marginal_fee(prior, platform.fee_per_nft_lamports, platform.max_fee_per_tx_lamports))
}

fn charge_fee<'info>(
    payer: &Signer<'info>,
    treasury: &UncheckedAccount<'info>,
    system: &Program<'info, System>,
    fee: u64,
) -> Result<()> {
    if fee == 0 {
        return Ok(());
    }
    system_program::transfer(
        CpiContext::new(
            system.to_account_info(),
            system_program::Transfer { from: payer.to_account_info(), to: treasury.to_account_info() },
        ),
        fee,
    )
}

#[allow(clippy::too_many_arguments)]
fn mpl_freeze_or_thaw<'info>(
    ix_index: u8,
    delegate: &AccountInfo<'info>,
    token_account: &AccountInfo<'info>,
    edition: &AccountInfo<'info>,
    mint: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    mpl_program: &AccountInfo<'info>,
    seeds: &[&[u8]],
) -> Result<()> {
    let (expected_edition, _) = Pubkey::find_program_address(
        &[b"metadata", TOKEN_METADATA_ID.as_ref(), mint.key.as_ref(), b"edition"],
        &TOKEN_METADATA_ID,
    );
    require_keys_eq!(*edition.key, expected_edition, StakingError::InvalidEdition);
    let ix = Instruction {
        program_id: TOKEN_METADATA_ID,
        accounts: vec![
            AccountMeta::new_readonly(*delegate.key, true),
            AccountMeta::new(*token_account.key, false),
            AccountMeta::new_readonly(*edition.key, false),
            AccountMeta::new_readonly(*mint.key, false),
            AccountMeta::new_readonly(*token_program.key, false),
        ],
        data: vec![ix_index],
    };
    invoke_signed(
        &ix,
        &[
            delegate.clone(),
            token_account.clone(),
            edition.clone(),
            mint.clone(),
            token_program.clone(),
            mpl_program.clone(),
        ],
        &[seeds],
    )?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn release_custody<'info>(
    pool: &Account<'info, Pool>,
    owner: &Signer<'info>,
    nft_mint: &Account<'info, Mint>,
    nft_edition: &UncheckedAccount<'info>,
    owner_nft_account: &Account<'info, TokenAccount>,
    nft_escrow: &UncheckedAccount<'info>,
    mpl_program: &UncheckedAccount<'info>,
    token_program: &Program<'info, Token>,
) -> Result<()> {
    let id = pool.id.to_le_bytes();
    let bump = [pool.bump];
    let seeds: &[&[u8]] = &[POOL_SEED, &id, &bump];
    match pool.staking_mode {
        StakingMode::FreezeDelegate => {
            mpl_freeze_or_thaw(
                MPL_THAW_DELEGATED,
                &pool.to_account_info(),
                &owner_nft_account.to_account_info(),
                nft_edition,
                &nft_mint.to_account_info(),
                &token_program.to_account_info(),
                mpl_program,
                seeds,
            )?;
            token::revoke(CpiContext::new(
                token_program.to_account_info(),
                Revoke { source: owner_nft_account.to_account_info(), authority: owner.to_account_info() },
            ))?;
        }
        StakingMode::Vault => {
            require_keys_eq!(
                nft_escrow.key(),
                get_associated_token_address(&pool.key(), &nft_mint.key()),
                StakingError::InvalidEscrow
            );
            token::transfer(
                CpiContext::new_with_signer(
                    token_program.to_account_info(),
                    Transfer {
                        from: nft_escrow.to_account_info(),
                        to: owner_nft_account.to_account_info(),
                        authority: pool.to_account_info(),
                    },
                    &[seeds],
                ),
                1,
            )?;
            token::close_account(CpiContext::new_with_signer(
                token_program.to_account_info(),
                CloseAccount {
                    account: nft_escrow.to_account_info(),
                    destination: owner.to_account_info(),
                    authority: pool.to_account_info(),
                },
                &[seeds],
            ))?;
        }
    }
    Ok(())
}

/// Add owed to the user's unpaid balance and pay as much as the vault holds; the remainder carries
/// over and is paid on a later claim once the founder tops up the vault.
fn settle_and_pay<'info>(
    user: &mut Account<'info, UserState>,
    owed: u64,
    pool: &Account<'info, Pool>,
    vault: &Account<'info, TokenAccount>,
    dest: &Account<'info, TokenAccount>,
    token_program: &Program<'info, Token>,
) -> Result<()> {
    user.unpaid = user.unpaid.checked_add(owed).ok_or(StakingError::MathOverflow)?;
    let pay = user.unpaid.min(vault.amount);
    if pay > 0 {
        let id = pool.id.to_le_bytes();
        let bump = [pool.bump];
        let seeds: &[&[u8]] = &[POOL_SEED, &id, &bump];
        token::transfer(
            CpiContext::new_with_signer(
                token_program.to_account_info(),
                Transfer {
                    from: vault.to_account_info(),
                    to: dest.to_account_info(),
                    authority: pool.to_account_info(),
                },
                &[seeds],
            ),
            pay,
        )?;
        user.unpaid -= pay;
        user.total_claimed = user.total_claimed.saturating_add(pay);
    }
    emit!(Claimed { pool: pool.key(), owner: user.owner, paid: pay, still_owed: user.unpaid });
    Ok(())
}

// ============================================================================ state

#[account]
#[derive(InitSpace)]
pub struct Platform {
    pub authority: Pubkey,
    pub treasury: Pubkey,
    pub fee_per_nft_lamports: u64,
    pub max_fee_per_tx_lamports: u64,
    pub pool_count: u64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum StakingMode {
    /// Non-custodial: NFT stays in the holder's wallet, frozen via Metaplex delegate.
    FreezeDelegate,
    /// Custodial: NFT is held in a pool-owned associated token account.
    Vault,
}

#[account]
#[derive(InitSpace)]
pub struct Pool {
    pub id: u64,
    pub admin: Pubkey,
    pub collection_key: Pubkey,
    pub verify_mode: u8,
    pub reward_mint: Pubkey,
    pub reward_vault: Pubkey,
    pub daily_emission_per_nft: u64,
    pub lockup_seconds: i64,
    pub staking_mode: StakingMode,
    pub paused: bool,
    pub acc_reward_per_unit: u128,
    pub last_update: i64,
    pub total_staked: u64,
    pub total_weight: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct StakeRecord {
    pub owner: Pubkey,
    pub pool: Pubkey,
    pub nft_mint: Pubkey,
    pub staked_at: i64,
    pub weight_bps: u32,
    pub reward_debt: u128,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct UserState {
    pub owner: Pubkey,
    pub pool: Pubkey,
    pub unpaid: u64,
    pub total_claimed: u64,
    pub staked_count: u32,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct RarityMultiplier {
    pub pool: Pubkey,
    pub nft_mint: Pubkey,
    pub bps: u32,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreatePoolParams {
    /// Verified collection mint (verify_mode 0) or verified creator address (verify_mode 1).
    pub collection_key: Pubkey,
    pub verify_mode: u8,
    pub daily_emission_per_nft: u64,
    pub lockup_seconds: i64,
    pub staking_mode: StakingMode,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Default)]
pub struct PoolConfigParams {
    pub daily_emission_per_nft: Option<u64>,
    pub lockup_seconds: Option<i64>,
    pub paused: Option<bool>,
    pub new_admin: Option<Pubkey>,
}

// ============================================================================ accounts

#[derive(Accounts)]
pub struct InitializePlatform<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(init, payer = authority, space = 8 + Platform::INIT_SPACE, seeds = [PLATFORM_SEED], bump)]
    pub platform: Account<'info, Platform>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdatePlatform<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [PLATFORM_SEED], bump = platform.bump, has_one = authority @ StakingError::Unauthorized)]
    pub platform: Account<'info, Platform>,
}

#[derive(Accounts)]
pub struct CreatePool<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [PLATFORM_SEED], bump = platform.bump)]
    pub platform: Box<Account<'info, Platform>>,
    #[account(
        init,
        payer = admin,
        space = 8 + Pool::INIT_SPACE,
        seeds = [POOL_SEED, platform.pool_count.to_le_bytes().as_ref()],
        bump
    )]
    pub pool: Box<Account<'info, Pool>>,
    pub reward_mint: Box<Account<'info, Mint>>,
    #[account(
        init,
        payer = admin,
        seeds = [REWARD_VAULT_SEED, pool.key().as_ref()],
        bump,
        token::mint = reward_mint,
        token::authority = pool
    )]
    pub reward_vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct FundRewards<'info> {
    pub funder: Signer<'info>,
    #[account(seeds = [POOL_SEED, pool.id.to_le_bytes().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(mut, address = pool.reward_vault)]
    pub reward_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = pool.reward_mint, token::authority = funder)]
    pub funder_token_account: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct SetPoolConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [POOL_SEED, pool.id.to_le_bytes().as_ref()], bump = pool.bump, has_one = admin @ StakingError::Unauthorized)]
    pub pool: Box<Account<'info, Pool>>,
}

#[derive(Accounts)]
pub struct SetRarityMultiplier<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [POOL_SEED, pool.id.to_le_bytes().as_ref()], bump = pool.bump, has_one = admin @ StakingError::Unauthorized)]
    pub pool: Box<Account<'info, Pool>>,
    pub nft_mint: Box<Account<'info, Mint>>,
    #[account(
        init_if_needed,
        payer = admin,
        space = 8 + RarityMultiplier::INIT_SPACE,
        seeds = [MULTIPLIER_SEED, pool.key().as_ref(), nft_mint.key().as_ref()],
        bump
    )]
    pub multiplier: Box<Account<'info, RarityMultiplier>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WithdrawUnusedRewards<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [POOL_SEED, pool.id.to_le_bytes().as_ref()], bump = pool.bump, has_one = admin @ StakingError::Unauthorized)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(mut, address = pool.reward_vault)]
    pub reward_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = pool.reward_mint)]
    pub destination: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct StakeNft<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [PLATFORM_SEED], bump = platform.bump)]
    pub platform: Box<Account<'info, Platform>>,
    #[account(mut, seeds = [POOL_SEED, pool.id.to_le_bytes().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(constraint = nft_mint.decimals == 0 && nft_mint.supply == 1 @ StakingError::NotAnNft)]
    pub nft_mint: Box<Account<'info, Mint>>,
    /// CHECK: PDA + owner + contents verified in verify_membership
    pub nft_metadata: UncheckedAccount<'info>,
    /// CHECK: master edition PDA verified before the freeze CPI (FreezeDelegate mode)
    pub nft_edition: UncheckedAccount<'info>,
    #[account(mut, token::mint = nft_mint, token::authority = owner, constraint = owner_nft_account.amount == 1 @ StakingError::NotTokenOwner)]
    pub owner_nft_account: Box<Account<'info, TokenAccount>>,
    /// CHECK: optional rarity multiplier PDA; address enforced by seeds, read only if initialized
    #[account(seeds = [MULTIPLIER_SEED, pool.key().as_ref(), nft_mint.key().as_ref()], bump)]
    pub multiplier: UncheckedAccount<'info>,
    #[account(
        init,
        payer = owner,
        space = 8 + StakeRecord::INIT_SPACE,
        seeds = [STAKE_SEED, pool.key().as_ref(), nft_mint.key().as_ref()],
        bump
    )]
    pub stake_record: Box<Account<'info, StakeRecord>>,
    #[account(
        init_if_needed,
        payer = owner,
        space = 8 + UserState::INIT_SPACE,
        seeds = [USER_SEED, pool.key().as_ref(), owner.key().as_ref()],
        bump
    )]
    pub user_state: Box<Account<'info, UserState>>,
    /// CHECK: must equal platform.treasury
    #[account(mut, address = platform.treasury @ StakingError::InvalidTreasury)]
    pub treasury: UncheckedAccount<'info>,
    /// CHECK: pool-owned ATA for the NFT (Vault mode); address verified in handler
    #[account(mut)]
    pub nft_escrow: UncheckedAccount<'info>,
    /// CHECK: Metaplex Token Metadata program
    #[account(address = TOKEN_METADATA_ID)]
    pub token_metadata_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// CHECK: instructions sysvar (fee-cap introspection)
    #[account(address = ix_sysvar::ID)]
    pub instructions: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ClaimRewards<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [PLATFORM_SEED], bump = platform.bump)]
    pub platform: Box<Account<'info, Platform>>,
    #[account(mut, seeds = [POOL_SEED, pool.id.to_le_bytes().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(
        mut,
        seeds = [STAKE_SEED, pool.key().as_ref(), stake_record.nft_mint.as_ref()],
        bump = stake_record.bump,
        has_one = owner @ StakingError::NotStaker
    )]
    pub stake_record: Box<Account<'info, StakeRecord>>,
    /// CHECK: optional rarity multiplier PDA
    #[account(seeds = [MULTIPLIER_SEED, pool.key().as_ref(), stake_record.nft_mint.as_ref()], bump)]
    pub multiplier: UncheckedAccount<'info>,
    #[account(mut, seeds = [USER_SEED, pool.key().as_ref(), owner.key().as_ref()], bump = user_state.bump)]
    pub user_state: Box<Account<'info, UserState>>,
    #[account(mut, address = pool.reward_vault)]
    pub reward_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = pool.reward_mint, token::authority = owner)]
    pub owner_reward_account: Box<Account<'info, TokenAccount>>,
    /// CHECK: must equal platform.treasury
    #[account(mut, address = platform.treasury @ StakingError::InvalidTreasury)]
    pub treasury: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    /// CHECK: instructions sysvar
    #[account(address = ix_sysvar::ID)]
    pub instructions: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct UnstakeNft<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [PLATFORM_SEED], bump = platform.bump)]
    pub platform: Box<Account<'info, Platform>>,
    #[account(mut, seeds = [POOL_SEED, pool.id.to_le_bytes().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, Pool>>,
    pub nft_mint: Box<Account<'info, Mint>>,
    /// CHECK: master edition PDA verified before the thaw CPI
    pub nft_edition: UncheckedAccount<'info>,
    #[account(mut, token::mint = nft_mint, token::authority = owner)]
    pub owner_nft_account: Box<Account<'info, TokenAccount>>,
    /// CHECK: pool-owned ATA (Vault mode); verified in release_custody
    #[account(mut)]
    pub nft_escrow: UncheckedAccount<'info>,
    #[account(
        mut,
        close = owner,
        seeds = [STAKE_SEED, pool.key().as_ref(), nft_mint.key().as_ref()],
        bump = stake_record.bump,
        has_one = owner @ StakingError::NotStaker
    )]
    pub stake_record: Box<Account<'info, StakeRecord>>,
    #[account(mut, seeds = [USER_SEED, pool.key().as_ref(), owner.key().as_ref()], bump = user_state.bump)]
    pub user_state: Box<Account<'info, UserState>>,
    #[account(mut, address = pool.reward_vault)]
    pub reward_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = pool.reward_mint, token::authority = owner)]
    pub owner_reward_account: Box<Account<'info, TokenAccount>>,
    /// CHECK: must equal platform.treasury
    #[account(mut, address = platform.treasury @ StakingError::InvalidTreasury)]
    pub treasury: UncheckedAccount<'info>,
    /// CHECK: Metaplex Token Metadata program
    #[account(address = TOKEN_METADATA_ID)]
    pub token_metadata_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    /// CHECK: instructions sysvar
    #[account(address = ix_sysvar::ID)]
    pub instructions: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct EmergencyUnstake<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [POOL_SEED, pool.id.to_le_bytes().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, Pool>>,
    pub nft_mint: Box<Account<'info, Mint>>,
    /// CHECK: master edition PDA verified before the thaw CPI
    pub nft_edition: UncheckedAccount<'info>,
    #[account(mut, token::mint = nft_mint, token::authority = owner)]
    pub owner_nft_account: Box<Account<'info, TokenAccount>>,
    /// CHECK: pool-owned ATA (Vault mode); verified in release_custody
    #[account(mut)]
    pub nft_escrow: UncheckedAccount<'info>,
    #[account(
        mut,
        close = owner,
        seeds = [STAKE_SEED, pool.key().as_ref(), nft_mint.key().as_ref()],
        bump = stake_record.bump,
        has_one = owner @ StakingError::NotStaker
    )]
    pub stake_record: Box<Account<'info, StakeRecord>>,
    #[account(mut, seeds = [USER_SEED, pool.key().as_ref(), owner.key().as_ref()], bump = user_state.bump)]
    pub user_state: Box<Account<'info, UserState>>,
    #[account(address = pool.reward_vault)]
    pub reward_vault: Box<Account<'info, TokenAccount>>,
    /// CHECK: Metaplex Token Metadata program
    #[account(address = TOKEN_METADATA_ID)]
    pub token_metadata_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

// ============================================================================ events & errors

#[event]
pub struct PoolCreated {
    pub pool: Pubkey,
    pub id: u64,
    pub admin: Pubkey,
    pub collection_key: Pubkey,
    pub reward_mint: Pubkey,
    pub staking_mode: StakingMode,
}

#[event]
pub struct RewardsFunded {
    pub pool: Pubkey,
    pub amount: u64,
}

#[event]
pub struct Staked {
    pub pool: Pubkey,
    pub owner: Pubkey,
    pub nft_mint: Pubkey,
    pub weight_bps: u32,
    pub fee_lamports: u64,
}

#[event]
pub struct Unstaked {
    pub pool: Pubkey,
    pub owner: Pubkey,
    pub nft_mint: Pubkey,
}

#[event]
pub struct EmergencyUnstaked {
    pub pool: Pubkey,
    pub owner: Pubkey,
    pub nft_mint: Pubkey,
    pub forfeited: u64,
}

#[event]
pub struct Claimed {
    pub pool: Pubkey,
    pub owner: Pubkey,
    pub paid: u64,
    pub still_owed: u64,
}

#[error_code]
pub enum StakingError {
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Platform fee exceeds hard ceiling")]
    FeeTooHigh,
    #[msg("Invalid verify mode")]
    InvalidVerifyMode,
    #[msg("Lockup too long")]
    LockupTooLong,
    #[msg("Pool is paused")]
    PoolPaused,
    #[msg("Invalid metadata account")]
    InvalidMetadata,
    #[msg("Invalid master edition account")]
    InvalidEdition,
    #[msg("NFT is not in this pool's collection")]
    NotInCollection,
    #[msg("Mint is not an NFT")]
    NotAnNft,
    #[msg("Signer does not hold this NFT")]
    NotTokenOwner,
    #[msg("Signer did not stake this NFT")]
    NotStaker,
    #[msg("Stake is still locked")]
    StillLocked,
    #[msg("Multiplier out of range (1.0x - 10.0x)")]
    MultiplierOutOfRange,
    #[msg("Insufficient rewards in vault")]
    InsufficientRewards,
    #[msg("Treasury account mismatch")]
    InvalidTreasury,
    #[msg("Escrow account mismatch")]
    InvalidEscrow,
    #[msg("Math overflow")]
    MathOverflow,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fee_bearing_discriminators_are_distinct() {
        assert!(is_fee_bearing(instruction::StakeNft::DISCRIMINATOR));
        assert!(is_fee_bearing(instruction::UnstakeNft::DISCRIMINATOR));
        assert!(is_fee_bearing(instruction::ClaimRewards::DISCRIMINATOR));
        assert!(!is_fee_bearing(instruction::EmergencyUnstake::DISCRIMINATOR));
        assert!(!is_fee_bearing(instruction::FundRewards::DISCRIMINATOR));
    }

    fn pool() -> Pool {
        Pool {
            id: 0,
            admin: Pubkey::default(),
            collection_key: Pubkey::default(),
            verify_mode: 0,
            reward_mint: Pubkey::default(),
            reward_vault: Pubkey::default(),
            daily_emission_per_nft: 10_000_000_000,
            lockup_seconds: 0,
            staking_mode: StakingMode::FreezeDelegate,
            paused: false,
            acc_reward_per_unit: 0,
            last_update: 0,
            total_staked: 0,
            total_weight: 0,
            bump: 255,
        }
    }

    #[test]
    fn update_pool_accrues_and_freezes_when_paused() {
        let mut p = pool();
        update_pool(&mut p, 86_400).unwrap();
        assert_eq!(math::pending(10_000, p.acc_reward_per_unit, 0).unwrap(), 10_000_000_000);
        p.paused = true;
        let before = p.acc_reward_per_unit;
        update_pool(&mut p, 10 * 86_400).unwrap();
        assert_eq!(p.acc_reward_per_unit, before);
        assert_eq!(p.last_update, 10 * 86_400);
        p.paused = false;
        update_pool(&mut p, 11 * 86_400).unwrap();
        assert_eq!(math::pending(30_000, p.acc_reward_per_unit, 0).unwrap(), 60_000_000_000);
    }

    #[test]
    fn pda_seeds_are_stable() {
        let (platform, _) = Pubkey::find_program_address(&[PLATFORM_SEED], &crate::ID);
        let (pool0, _) = Pubkey::find_program_address(&[POOL_SEED, &0u64.to_le_bytes()], &crate::ID);
        assert_ne!(platform, pool0);
    }
}
