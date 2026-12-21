#include "Combat/PFHealthComponent.h"

#include "Engine/World.h"
#include "Net/UnrealNetwork.h"
#include "ProjectFrontline.h"

UPFHealthComponent::UPFHealthComponent()
{
	PrimaryComponentTick.bCanEverTick = false;
	SetIsReplicatedByDefault(true);
}

void UPFHealthComponent::BeginPlay()
{
	Super::BeginPlay();
	if (GetOwner() && GetOwner()->HasAuthority())
	{
		ResetHealth();
	}
}

void UPFHealthComponent::GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const
{
	Super::GetLifetimeReplicatedProps(OutLifetimeProps);
	DOREPLIFETIME(UPFHealthComponent, Health);
	DOREPLIFETIME(UPFHealthComponent, bDead);
	DOREPLIFETIME(UPFHealthComponent, SpawnProtectionEnd);
}

bool UPFHealthComponent::IsSpawnProtected() const
{
	const UWorld* World = GetWorld();
	return World && World->GetServerWorldTimeSeconds() < SpawnProtectionEnd;
}

void UPFHealthComponent::ResetHealth()
{
	Health = MaxHealth;
	bDead = false;
	if (UWorld* World = GetWorld())
	{
		SpawnProtectionEnd = World->GetServerWorldTimeSeconds() + SpawnProtectionSeconds;
	}
	OnRep_Health();
}

void UPFHealthComponent::ClearSpawnProtection()
{
	SpawnProtectionEnd = 0.f;
}

bool UPFHealthComponent::ApplyDamage(float Amount, EPFHitZone Zone, AController* Killer)
{
	if (!GetOwner() || !GetOwner()->HasAuthority())
	{
		return false;
	}
	if (bDead || Amount <= 0.f)
	{
		return false;
	}
	// Spawn protection still lets the shot register (tracer + hitmarker) but it
	// cannot kill someone who just spawned.
	if (IsSpawnProtected())
	{
		Amount = 0.f;
	}

	Health = FMath::Max(0.f, Health - Amount);
	OnHealthChanged.Broadcast(Health, MaxHealth, -Amount);
	OnRep_Health();

	if (Health <= 0.f)
	{
		bDead = true;
		OnDeath.Broadcast(GetOwner(), Killer, Zone);
		return true;
	}
	return false;
}

void UPFHealthComponent::OnRep_Health()
{
	OnHealthChanged.Broadcast(Health, MaxHealth, 0.f);
}
